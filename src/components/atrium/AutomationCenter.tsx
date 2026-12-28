import React, { useState, useMemo } from 'react';
import { Z_CLASS } from '../../overlays/constants';

import { useMutation, useQuery, useConvex } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useUI } from '../../contexts/UIContext';
import { AutomationMessageType, Invoice } from '../../types';
import { useTerminology, useIsLegal, useIsUnified } from '../../contexts/ProductContext';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/ConfirmDialog';
// ATR-13: the ONE outstanding-balance contract (V2 financial truth) — the
// bulk reminder targets tenants with real arrears, not every phone on file.
import { invoiceOutstanding } from '../../utils/invoiceFinancials';
import { useFinanceState } from '../../contexts/FinanceContext';
import { ComposeModal } from './ComposeModal';
import { buildMessage } from '../../utils/messageTemplates';
import { resolveTemplateFor, buildVarsForOrder, FirmTemplateMapping } from '../../utils/deliveryErrors';
import { buildEmailHtml } from '../../utils/emailTemplate';
import { buildPortalButtonHtml, buildTenantPortalLoginUrl } from '../../utils/emailDelivery';
import { MSG_TYPE_LABELS, getMsgTypeLabel } from '../../utils/messageTypes';
import { PenLine, Calendar, AlertTriangle, Receipt, Zap, Lock, Wallet, ClipboardList, Users, Gift, Wrench, Megaphone, FileText, Mail } from 'lucide-react';

// ── Icons ─────────────────────────────────────────────────────────────────
const WhatsAppIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor">
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
  </svg>
);
const SendIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
    <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
  </svg>
);
const ZapIcon = ({ className = "w-4 h-4" }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
  </svg>
);

// ── Icons (labels live in utils/messageTypes — single source of truth) ───
const MSG_TYPE_ICONS: Record<string, React.ReactNode> = {
  custom: <PenLine className="w-3.5 h-3.5" />, rent_reminder: <Calendar className="w-3.5 h-3.5" />, late_notice: <AlertTriangle className="w-3.5 h-3.5" />, payment_receipt: <Receipt className="w-3.5 h-3.5" />,
  service_charge_alert: <Zap className="w-3.5 h-3.5" />, access_restriction: <Lock className="w-3.5 h-3.5" />, penalty_notice: <Wallet className="w-3.5 h-3.5" />, lease_renewal: <ClipboardList className="w-3.5 h-3.5" />,
  welcome_note: <Users className="w-3.5 h-3.5" />, promotion: <Gift className="w-3.5 h-3.5" />, vendor_update: <Wrench className="w-3.5 h-3.5" />, general_announcement: <Megaphone className="w-3.5 h-3.5" />, maintenance_update: <Wrench className="w-3.5 h-3.5" />
};
const getMsgTypeIcon = (type: string) => (MSG_TYPE_ICONS as any)[type] || <FileText className="w-3.5 h-3.5" />;

// ── Main Component ────────────────────────────────────────────────────────
const AutomationCenter: React.FC = () => {
  const terminology = useTerminology();
  // UX-34: the two automation surfaces link to each other — property firms
  // get the pointer to the matter-workflow recipes only when the firm has
  // legal capability.
  const isLegal = useIsLegal();
  const isUnified = useIsUnified();
  const { currentUser, bearerToken } = useAuth();
  const { coreState, coreActions } = useCoreState();
  const convex = useConvex();
  const firmId = coreState.firmDetails?.id || currentUser?.firmId || '';

  // FIX: previously read `coreState.automationLogs` — a key getFirmData never
  // returns — so the message-log feed and all 3 KPIs (Total Sent / via
  // WhatsApp / Today) were permanently empty, even seconds after a successful
  // bulk send. Switched to the real live query (sentry.getAutomationLogs).
  const liveLogs = useQuery(
    api.sentry.getAutomationLogs,
    firmId ? { firmId, limit: 100, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined) } : 'skip'
  );
  const logs = (liveLogs ?? (coreState as any).automationLogs ?? []) as any[];
  const logAuto = useMutation(api.sentry.logAutomation);
  const { addToast, navigateTo } = useUI();

  // ── Billing Policies (Late fee + partial payments) ──────────────────────
  // User, 2026-09-12: "remember to ensure there is the possibility of partial
  // payment. this is something not all people may subscribe to because it
  // could build a bad relationship... i think this is where the fine (for
  // default in payment on time)." Partial payments default ON (the
  // possibility exists from the onset); the fine is the counterweight.
  const firmAutomation = (coreState.firmDetails as any)?.automationSettings || {};
  const [penaltyRateInput, setPenaltyRateInput] = useState<string>(
    String(firmAutomation.latePenaltyRate ?? 0));
  const [allowPartialInput, setAllowPartialInput] = useState<boolean>(
    firmAutomation.allowPartialPayments !== false);

  const handleSaveBillingPolicies = async () => {
    const rate = Math.max(0, Math.min(50, Number(penaltyRateInput) || 0));
    try {
      await coreActions.handleUpdateFirmDetails({
        ...coreState.firmDetails,
        automationSettings: {
          ...firmAutomation,
          latePenaltyRate: rate,
          allowPartialPayments: allowPartialInput,
        },
      });
      setPenaltyRateInput(String(rate));
      addToast(`Billing policies saved — late fee ${rate}% per defaulting cycle, partial payments ${allowPartialInput ? 'accepted' : 'off'}.`, { type: 'success' });
    } catch (e: any) {
      console.error('[AutomationCenter] billing policies save failed:', e);
      addToast(e?.message || 'Failed to save billing policies. Please try again.', { type: 'error' });
    }
  };

  // ── Firm's CONFIGURED WhatsApp template mappings (Settings →
  // Communications → WhatsApp Templates). The bulk rent reminder uses the
  // firm's REAL Meta template — exact name + language + variable order —
  // instead of the old hardcoded "atrium_rent_reminder" guess.
  const templateMappings = useQuery(
    api.whatsappTemplates.getWhatsAppTemplateMappings,
    currentUser?.email && bearerToken
      ? { sessionToken: bearerToken, userEmail: currentUser.email }
      : 'skip'
  ) as FirmTemplateMapping[] | undefined;

  const [showCompose, setShowCompose] = useState(false);

  // ── ATR-13: tenant ARREARS map (audit fix, 2026-12-11) ────────────────────
  // The bulk reminders used to target EVERY tenant with a phone/email,
  // including residents who are fully paid — burning WhatsApp quota and
  // damaging trust. Outstanding now comes from the ONE invoice contract
  // (invoiceOutstanding) matched through the tenant contact link
  // (rentalDetails.tenantContactId, falling back to the property's
  // contactId). A tenant with no invoices at all is NOT in arrears and is
  // skipped — an absent invoice is not a debt.
  const { financeState } = useFinanceState();
  const invoices = financeState.invoices;
  const { confirm, ConfirmDialog } = useConfirm();
  const arrearsByProperty = useMemo(() => {
    const map = new Map<string, { outstanding: number; invoiceCount: number }>();
    const byContact = new Map<string, Invoice[]>();
    for (const inv of invoices || []) {
      // Reversed/Void rows carry no debt; Draft rows are not yet demands.
      if (inv.status === 'Paid' || inv.status === 'Void' || inv.status === 'Reversed' || inv.status === 'Draft') continue;
      const contactKey = String(inv.client?.id || '').trim();
      if (!contactKey) continue;
      const list = byContact.get(contactKey) || [];
      list.push(inv);
      byContact.set(contactKey, list);
    }
    for (const p of coreState.properties || []) {
      const tenantContactId = String(p.rentalDetails?.tenantContactId || p.contactId || '').trim();
      if (!tenantContactId) continue;
      const tenantInvoices = byContact.get(tenantContactId) || [];
      const outstanding = tenantInvoices.reduce((sum: number, inv: Invoice) => sum + invoiceOutstanding(inv), 0);
      if (outstanding > 0) map.set(p.id, { outstanding, invoiceCount: tenantInvoices.length });
    }
    return map;
  }, [invoices, coreState.properties]);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [templates, setTemplates] = useState<Record<string, string>>(coreState.firmDetails?.automationSettings?.automationTemplates || {});
  const [newTemplateKey, setNewTemplateKey] = useState('');
  
  const updateFirmDetails = useMutation(api.myFunctions.updateFirmSettings);

  const handleAddCustomTemplate = () => {
    if (!newTemplateKey.trim()) return;
    const key = newTemplateKey.trim().toLowerCase().replace(/\s+/g, '_');
    if (templates[key]) {
        addToast('A template with this name already exists', { type: 'error' });
        return;
    }
    setTemplates(prev => ({ ...prev, [key]: '' }));
    setNewTemplateKey('');
    addToast(`Added "${newTemplateKey}" to templates. Scroll down to edit.`, { type: 'success' });
  };

  const handleSaveTemplates = async () => {
    try {
      await updateFirmDetails({
        firmId,
        settings: {
          automationSettings: {
            ...coreState.firmDetails?.automationSettings,
            automationTemplates: templates
          }
        }
      });
      addToast('Templates saved successfully', { type: 'success' });
      setShowTemplates(false);
    } catch (e: any) {
      addToast(`Failed to save templates: ${e.message}`, { type: 'error' });
    }
  };

  const stats = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return {
      total: logs.length,
      whatsapp: logs.filter(l => l.channel === 'whatsapp').length,
      today: logs.filter(l => l.sentAt >= today.getTime()).length,
    };
  }, [logs]);

  const handleBulkRentReminder = async () => {
    const occupied = (coreState.properties || []).filter(p => p.rentalDetails?.tenantPhone);
    // ATR-13 (audit fix): only tenants with REAL arrears get a reminder —
    // residents who are fully paid (or have no outstanding invoices at all)
    // are skipped, so the firm's WhatsApp quota is spent on actual debts and
    // no paid-up resident ever receives an embarrassing "you owe" message.
    const props = occupied.filter(p => (arrearsByProperty.get(p.id)?.outstanding || 0) > 0);
    const skippedPaid = occupied.length - props.length;
    if (props.length === 0) {
      addToast(
        occupied.length === 0
          ? `No occupied ${terminology.matter.toLowerCase() === 'property' ? 'properties' : terminology.matter.toLowerCase() + 's'} with phone numbers found`
          : 'No tenant is in rent arrears right now — every occupied unit with a phone number is fully paid. No reminders sent.',
        { type: 'error' },
      );
      return;
    }
    // Resolve the firm's CONFIGURED rent-reminder template (name, language
    // chain, variable order) — falls back to the legacy default only when
    // nothing is configured.
    const tpl = resolveTemplateFor('rent_reminder', templateMappings);
    if (!tpl) {
      addToast('No WhatsApp template mapped for rent reminders yet — open Settings → Communications → WhatsApp Templates to sync and map your approved template.', { type: 'error' });
      return;
    }
    // ATR-13: explicit confirmation before a bulk send — the dialog states
    // exactly who will be messaged (arrears tenants only), the total being
    // demanded, and how many paid-up tenants are excluded.
    const totalArrears = props.reduce((sum, p) => sum + (arrearsByProperty.get(p.id)?.outstanding || 0), 0);
    const okToSend = await confirm({
      title: `Send ${props.length} WhatsApp rent reminder${props.length === 1 ? '' : 's'}?`,
      message: `Only tenants with outstanding rent receive a reminder — ${props.length} of ${occupied.length} occupied unit${occupied.length === 1 ? '' : 's'}${skippedPaid > 0 ? ` (${skippedPaid} fully paid — excluded)` : ''}. Combined arrears: ₦${totalArrears.toLocaleString('en-NG')}.`,
      confirmLabel: 'Send reminders',
      cancelLabel: 'Cancel',
      context: props.slice(0, 5).map(p => `${p.rentalDetails?.tenantName || 'Resident'} — ${p.address} (₦${(arrearsByProperty.get(p.id)?.outstanding || 0).toLocaleString('en-NG')})`).join('\n') + (props.length > 5 ? `\n… and ${props.length - 5} more` : ''),
    });
    if (!okToSend) return;
    addToast(`Sending ${Math.min(props.length, 20)} reminder(s) via template "${tpl.name}"…`, { type: 'info' });
    let sent = 0, failed = 0;
    for (const p of props.slice(0, 20)) {
      const phone = p.rentalDetails!.tenantPhone!;
      const tenantName = p.rentalDetails?.tenantName || 'Resident';
      const rentAmount = p.rentalDetails?.rentAmount || 0;
      const address = p.address;
      const plainMsg = buildMessage('rent_reminder', address, tenantName, rentAmount, undefined, coreState.firmDetails?.automationSettings?.automationTemplates);
      try {
        // Template send — ONE call: the server walks the locale chain
        // (configured language → en → en_US → en_GB) automatically when
        // Meta reports the name+language pair as not found, and charges
        // the monthly quota once instead of once per locale retry.
        const tplVars = tpl.buildVars({ tenantName, amount: rentAmount, address, firmName: coreState.firmDetails?.name });
        const finalResult = await convex.action(api.communications.sendWhatsApp, {
          to: phone,
          messageText: plainMsg,
          templateName: tpl.name,
          templateVars: tplVars,
          templateLanguage: tpl.languages[0],
          firmId,
          sessionToken: (bearerToken ?? undefined),
        });
        // MESSAGES FIX: an honest status — a simulated result means the
        // provider is not configured and NOTHING was delivered; "sent" is
        // only claimed when the gateway accepted the message.
        const status = finalResult.success && !finalResult.simulated ? 'sent' : finalResult.simulated ? 'simulated' : 'failed';
        if (status === 'sent') sent++; else failed++;
        // The send RESULT drives the counters; the log write is isolated so
        // a logging failure can never flip a delivered message to "failed"
        // (previously the errorMessage arg was rejected by Convex validation
        // and this catch counted real sends as failures).
        try {
          await logAuto({ firmId, userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined), unitId: p.id, messageType: 'rent_reminder', channel: 'whatsapp', recipient: phone, messagePreview: plainMsg, status, errorMessage: status === 'sent' ? undefined : finalResult.error, errorClass: status === 'sent' ? undefined : (finalResult as any).errorClass, triggeredBy: currentUser?.id });
        } catch (logErr) {
          console.error('[BulkReminder] automation log write failed (send already completed):', logErr);
        }
      } catch (e: any) {
        failed++;
        console.error(`[BulkReminder] Failed for ${phone}:`, e.message);
      }
    }
    if (sent > 0) addToast(`${sent} WhatsApp reminder(s) delivered`, { type: 'success' });
    if (failed > 0) addToast(`${failed} reminder(s) failed — see the reason per recipient in Messages → Sent.`, { type: 'error' });
  };

  // ── BULK EMAIL RENT REMINDERS ──────────────────────────────────────
  // The WhatsApp-free reminder channel while Chakra is billing-gated:
  // same message builder, same honest status logging — delivered by Brevo
  // to every occupied property with a tenant email on file.
  // ATR-13: the email channel honours the same arrears filter — fully-paid
  // residents are never reminded, via email either.
  const handleBulkEmailReminder = async () => {
    const occupied = (coreState.properties || []).filter(p => (p.rentalDetails?.tenantEmail || '').trim());
    const props = occupied.filter(p => (arrearsByProperty.get(p.id)?.outstanding || 0) > 0);
    const skippedPaid = occupied.length - props.length;
    if (props.length === 0) {
      addToast(
        occupied.length === 0
          ? `No occupied ${terminology.matter.toLowerCase() === 'property' ? 'properties' : terminology.matter.toLowerCase() + 's'} with tenant emails found — add tenant emails on the Units tab.`
          : 'No tenant is in rent arrears right now — every occupied unit with an email on file is fully paid. No reminders sent.',
        { type: 'error' },
      );
      return;
    }
    const firmName = coreState.firmDetails?.name || 'PracticePro';
    addToast(`Emailing ${Math.min(props.length, 50)} rent reminder(s)…`, { type: 'info' });
    let sent = 0, failed = 0;
    for (const p of props.slice(0, 50)) {
      const to = (p.rentalDetails!.tenantEmail || '').trim();
      const tenantName = p.rentalDetails?.tenantName || 'Resident';
      const rentAmount = p.rentalDetails?.rentAmount || 0;
      const address = p.address;
      const plainMsg = buildMessage('rent_reminder', address, tenantName, rentAmount, undefined, coreState.firmDetails?.automationSettings?.automationTemplates);
      try {
        const result = await convex.action(api.communications.sendEmail, {
          to,
          toName: tenantName,
          senderName: firmName,
          replyTo: currentUser?.email || undefined,
          subject: `Rent reminder — ${tenantName} (${address || 'your unit'})`,
          htmlContent: buildEmailHtml({
            firmName,
            productName: 'Atrium',
            body: plainMsg + buildPortalButtonHtml(buildTenantPortalLoginUrl(to)),
            footerNote: 'This is an official rent reminder from your property manager.',
          }),
          firmId,
          sessionToken: (bearerToken ?? undefined),
        });
        const status = result?.success && !result?.simulated ? 'sent' : result?.simulated ? 'simulated' : 'failed';
        if (status === 'sent') sent++; else failed++;
        try {
          await logAuto({
            firmId,
            userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
            unitId: p.id, messageType: 'rent_reminder', channel: 'email',
            recipient: to, messagePreview: plainMsg, status,
            errorMessage: status === 'sent' ? undefined : (result as any)?.error,
            triggeredBy: currentUser?.id,
          });
        } catch (logErr) {
          console.error('[BulkEmailReminder] automation log write failed (send already completed):', logErr);
        }
      } catch (e: any) {
        failed++;
        console.error(`[BulkEmailReminder] Failed for ${to}:`, e.message);
      }
    }
    if (sent > 0) addToast(`${sent} email reminder(s) delivered`, { type: 'success' });
    if (failed > 0) addToast(`${failed} reminder(s) failed — see the reason per recipient in Messages → Sent.`, { type: 'error' });
  };

  return (
    <div className="min-h-full flex flex-col text-slate-900 dark:text-white sm:overflow-hidden">
      {/* Header */}
      <div className="flex-shrink-0 px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">Automated Messages</h2>
          <p className="text-xs text-slate-500 mt-0.5">WhatsApp · Email · Portal reminders, sent automatically</p>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar flex-nowrap">
          {(isLegal || isUnified) && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigateTo('settings', null, { settingsTargetId: 'automation-settings' })}
              title="Matter workflow automations (matter created, hearing prep, task rescue) live in Settings → Templates → Automations."
            >
              Matter workflows → Settings
            </Button>
          )}
          <button onClick={() => setShowTemplates(true)} className="flex items-center gap-2 px-3 py-2 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-900 dark:text-white text-xs font-bold rounded-lg transition-colors whitespace-nowrap">
            <PenLine className="w-3.5 h-3.5" /> Templates
          </button>
          <button onClick={handleBulkRentReminder} className="flex items-center gap-2 px-3 py-2 bg-green-100 dark:bg-green-900/30 hover:bg-green-200 dark:hover:bg-green-900/50 text-green-700 dark:text-green-400 text-xs font-bold rounded-lg border border-green-200 dark:border-green-800 transition-colors whitespace-nowrap">
            <WhatsAppIcon /> Bulk
          </button>
          <button onClick={handleBulkEmailReminder} className="flex items-center gap-2 px-3 py-2 bg-sky-100 dark:bg-sky-900/30 hover:bg-sky-200 dark:hover:bg-sky-900/50 text-sky-700 dark:text-sky-400 text-xs font-bold rounded-lg border border-sky-200 dark:border-sky-800 transition-colors whitespace-nowrap" title="Email rent reminders to every occupied property with a tenant email — the WhatsApp-free channel while Chakra is billing-gated.">
            <Mail className="w-3.5 h-3.5" /> Email Bulk
          </button>
          <button onClick={() => setShowCompose(true)} className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-lg transition-colors whitespace-nowrap">
            <SendIcon /> New Message
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="flex-shrink-0 grid grid-cols-3 gap-3 px-6 py-4">
        <div className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg p-4 text-center">
          <p className="text-2xl font-black text-slate-900 dark:text-white">{stats.total}</p>
          <p className="text-2xs text-slate-500 uppercase tracking-wider mt-1">Total Sent</p>
        </div>
        <div className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg p-4 text-center">
          <p className="text-2xl font-black text-green-400">{stats.whatsapp}</p>
          <p className="text-2xs text-slate-500 uppercase tracking-wider mt-1">via WhatsApp</p>
        </div>
        <div className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg p-4 text-center">
          <p className="text-2xl font-black text-sky-400">{stats.today}</p>
          <p className="text-2xs text-slate-500 uppercase tracking-wider mt-1">Today</p>
        </div>
      </div>

      {/* Automation Rules Accordion & Late Fee Callout */}
      <div className="flex-shrink-0 px-6 pb-3 space-y-3">
        <div className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-800 rounded-lg overflow-hidden">
          <button 
            onClick={() => setShowHowItWorks(!showHowItWorks)} 
            className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-100 dark:hover:bg-zinc-800/50 transition-colors"
          >
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ZapIcon className="w-4 h-4 text-emerald-400" />
                How Automations Work
              </p>
              <p className="text-2xs text-slate-500 mt-0.5">Click to {showHowItWorks ? 'collapse' : 'expand'} the active automation rules</p>
            </div>
            <span className="text-slate-500 text-lg">{showHowItWorks ? '−' : '+'}</span>
          </button>
          
          {showHowItWorks && (
            <div className="px-4 pb-4 border-t border-slate-200 dark:border-zinc-800 pt-3 animate-fade-in">
              <table className="w-full text-2xs text-left">
                <thead className="text-slate-500 dark:text-zinc-400 uppercase tracking-widest border-b border-slate-200 dark:border-zinc-800">
                  <tr>
                    <th className="pb-2 font-semibold">Rule</th>
                    <th className="pb-2 font-semibold">Trigger</th>
                    <th className="pb-2 font-semibold">Message Sent</th>
                  </tr>
                </thead>
                <tbody className="text-slate-600 dark:text-zinc-300">
                  <tr className="border-b border-slate-200 dark:border-zinc-800/50">
                    <td className="py-2 flex items-center gap-1"><span className="text-emerald-500"></span> T-7 Rent Reminder</td>
                    <td className="py-2">7 days before lease end</td>
                    <td className="py-2">Rent reminder template</td>
                  </tr>
                  <tr className="border-b border-slate-200 dark:border-zinc-800/50">
                    <td className="py-2 flex items-center gap-1"><span className="text-rose-500"></span> T+1 Late Notice</td>
                    <td className="py-2">1 day after due date</td>
                    <td className="py-2">Late notice + penalty warning</td>
                  </tr>
                  <tr className="border-b border-slate-200 dark:border-zinc-800/50">
                    <td className="py-2 flex items-center gap-1"><span className="text-sky-500"></span> On Payment: Receipt</td>
                    <td className="py-2">Ledger entry "cleared"</td>
                    <td className="py-2">Payment receipt template</td>
                  </tr>
                  <tr>
                    <td className="py-2 flex items-center gap-1"><span className="text-amber-500"></span> Defaulter Alert</td>
                    <td className="py-2">Ledger entry "defaulted"</td>
                    <td className="py-2">Internal manager alert</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-900/30 rounded-lg p-3">
          <div className="flex items-start gap-3">
            <div className="p-1.5 bg-amber-500/20 text-amber-600 dark:text-amber-500 rounded-lg"></div>
            <div className="flex-1">
              <h4 className="text-xs font-bold text-amber-600 dark:text-amber-400">Billing Policies</h4>
              <p className="text-2xs text-slate-500 dark:text-zinc-400 mt-0.5 mb-3 leading-relaxed">
                How your firm handles residents who pay late or incomplete. The fine for default
                applies per cycle settled late or left overdue; partial payments let residents
                bank what they have while the remainder stays owed.
              </p>

              {/* Late penalty rate */}
              <div className="flex items-center gap-2 mb-2.5">
                <span className="text-2xs text-slate-500 w-28 flex-shrink-0">Late fee (fine for default):</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  inputMode="decimal"
                  value={penaltyRateInput}
                  onChange={(e) => setPenaltyRateInput(e.target.value)}
                  aria-label="Late penalty rate percent"
                  className="w-20 px-2 py-1 text-xs font-bold text-slate-900 dark:text-zinc-100 bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded focus:ring-2 focus:ring-amber-500 focus:border-transparent outline-none"
                />
                <span className="text-2xs text-slate-500">% per defaulting cycle</span>
              </div>

              {/* Partial payments toggle */}
              <label className="flex items-center gap-2 mb-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allowPartialInput}
                  onChange={(e) => setAllowPartialInput(e.target.checked)}
                  className="w-4 h-4 accent-amber-500 cursor-pointer"
                />
                <span className="text-2xs text-slate-600 dark:text-zinc-300 leading-snug">
                  Accept partial payments
                  <span className="text-slate-500"> — {allowPartialInput
                    ? 'residents can bank part of a charge; the cycle stays amber until completed.'
                    : 'off: cycles settle in full or stay owed — some managers prefer this with persistently late residents.'}</span>
                </span>
              </label>

              <button
                onClick={handleSaveBillingPolicies}
                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-lg transition-colors"
              >
                Save Policies
              </button>
              <p className="text-2xs text-slate-500 mt-1.5 italic">
                Fines are surfaced per defaulting cycle in the payment drawer and collected at settlement.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* MESSAGES OVERHAUL: the Message Logs feed was removed — it
          duplicated Messages → Sent one navigation away. This card routes
          users to the single send-history instead. */}
      <div className="flex-shrink-0 px-6 pb-6 pt-2 mt-2 border-t border-slate-200 dark:border-zinc-800">
        <button
          onClick={() => navigateTo('messaging', undefined, { initialTab: 'outbox' })}
          className="bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-800 hover:border-emerald-600/50 w-full rounded-lg px-4 py-4 flex items-center justify-between transition-colors group"
        >
          <div className="flex items-center gap-3 text-left">
            <SendIcon />
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">Sent messages & delivery history</p>
              <p className="text-2xs text-slate-500 mt-0.5">
                Every message this firm has sent — per-recipient status and failure reasons — lives in Messages → Sent.
              </p>
            </div>
          </div>
          <span className="text-slate-500 group-hover:text-emerald-400 text-lg">→</span>
        </button>
      </div>

      {showCompose && <ComposeModal firmId={firmId} onClose={() => setShowCompose(false)} onToast={(msg) => addToast(msg, { type: msg.includes('Error') || msg.includes('Failed') ? 'error' : 'success' })} />}
      {/* ATR-13: the bulk-send confirmation dialog (arrears-only targeting). */}
      {ConfirmDialog}
      
      {/* Focus veil (owner brief 2026-12-28): dim + blur the page behind the
          templates pull-out so attention stays on the drawer. Visual only —
          dismissal stays with the drawer's own × button, exactly as before. */}
      {showTemplates && (
        <div className={`fixed inset-0 ${Z_CLASS.panelVeil} bg-black/30 backdrop-blur-sm`} aria-hidden="true" />
      )}
      {showTemplates && (
        <div className={`fixed inset-y-0 right-0 ${Z_CLASS.sidePanel} w-full max-w-md bg-white dark:bg-zinc-900 border-l border-slate-200 dark:border-zinc-800 shadow-2xl flex flex-col animate-slide-in-right`}>
          <div className="p-5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white text-lg">Message Templates</h3>
              <p className="text-xs text-slate-500">Customise automated messages</p>
            </div>
            <button onClick={() => setShowTemplates(false)} className="text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white text-xl">×</button>
          </div>
          <div className="flex-1 overflow-y-auto p-5 space-y-6">
            <div className="bg-slate-100 dark:bg-zinc-800/50 p-4 rounded-lg border border-slate-200 dark:border-zinc-700/50 mb-6 space-y-2">
              <strong className="text-slate-700 dark:text-zinc-300 text-sm block mb-1">Available Variables:</strong>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                <code className="text-emerald-400 text-2xs">{"{{TENANT_NAME}}"}</code>
                <code className="text-emerald-400 text-2xs">{"{{PROPERTY_ADDRESS}}"}</code>
                <code className="text-emerald-400 text-2xs">{"{{AMOUNT}}"}</code>
                <code className="text-emerald-400 text-2xs">{"{{SERVICE_CHARGE}}"}</code>
                <code className="text-emerald-400 text-2xs">{"{{CAUTION_DEPOSIT}}"}</code>
                <code className="text-emerald-400 text-2xs">{"{{LEGAL_FEE}}"}</code>
                <code className="text-emerald-400 text-2xs">{"{{AGENCY_FEE}}"}</code>
                <code className="text-emerald-400 text-2xs">{"{{DUE_DATE}}"}</code>
              </div>
            </div>

            <div className="space-y-6">
              <h4 className="text-2xs font-black text-slate-500 dark:text-zinc-400 uppercase tracking-widest border-b border-slate-200 dark:border-zinc-800 pb-1">Revenue Pipeline</h4>
              {Object.entries(MSG_TYPE_LABELS).filter(([k]) => ['rent_reminder', 'late_notice', 'payment_receipt', 'penalty_notice', 'service_charge_alert'].includes(k)).map(([k, label]) => (
                <div key={k}>
                  <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 flex items-center gap-1.5">
                    {MSG_TYPE_ICONS[k as AutomationMessageType]} {label}
                  </label>
                  <textarea 
                    value={templates[k] !== undefined ? templates[k] : buildMessage(k as AutomationMessageType, '{{PROPERTY_ADDRESS}}', '{{TENANT_NAME}}', 0)} 
                    onChange={e => setTemplates(prev => ({ ...prev, [k]: e.target.value }))}
                    rows={3}
                    className="w-full bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              ))}

              <h4 className="text-2xs font-black text-slate-500 dark:text-zinc-400 uppercase tracking-widest border-b border-slate-200 dark:border-zinc-800 pb-1 pt-4">CRM & Announcements</h4>
              {Object.entries(MSG_TYPE_LABELS).filter(([k]) => ['welcome_note', 'promotion', 'vendor_update', 'general_announcement', 'maintenance_update'].includes(k)).map(([k, label]) => (
                <div key={k}>
                  <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 flex items-center gap-1.5">
                    {getMsgTypeIcon(k)} {label}
                  </label>
                  <textarea 
                    value={templates[k] !== undefined ? templates[k] : buildMessage(k as AutomationMessageType, '{{PROPERTY_ADDRESS}}', '{{TENANT_NAME}}', 0)} 
                    onChange={e => setTemplates(prev => ({ ...prev, [k]: e.target.value }))}
                    rows={3}
                    className="w-full bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              ))}

              {/* Custom Templates */}
              {Object.keys(templates).filter(k => !MSG_TYPE_LABELS[k as AutomationMessageType]).length > 0 && (
                <>
                  <h4 className="text-2xs font-black text-slate-500 dark:text-zinc-400 uppercase tracking-widest border-b border-slate-200 dark:border-zinc-800 pb-1 pt-4">Custom Templates</h4>
                  {Object.keys(templates).filter(k => !MSG_TYPE_LABELS[k as AutomationMessageType]).map(k => (
                    <div key={k} className="group relative">
                      <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1 flex items-center justify-between">
                        <span className="flex items-center gap-1.5">{getMsgTypeLabel(k)}</span>
                        <button 
                          onClick={() => {
                            const next = { ...templates };
                            delete next[k];
                            setTemplates(next);
                          }}
                          className="text-slate-600 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-500 text-2xs opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity"
                        >
                          Delete
                        </button>
                      </label>
                      <textarea 
                        value={templates[k]} 
                        onChange={e => setTemplates(prev => ({ ...prev, [k]: e.target.value }))}
                        rows={3}
                        className="w-full bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500"
                        placeholder="Type message content here..."
                      />
                    </div>
                  ))}
                </>
              )}

              {/* Add New Template Input */}
              <div className="pt-4 border-t border-slate-200 dark:border-zinc-800">
                <label className="block text-2xs font-black text-slate-500 uppercase tracking-widest mb-2">Create New Template</label>
                <div className="flex gap-2">
                  <input 
                    value={newTemplateKey}
                    onChange={e => setNewTemplateKey(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleAddCustomTemplate()}
                    placeholder="e.g. Easter Greeting"
                    className="flex-1 bg-slate-50 dark:bg-zinc-800/60 border border-slate-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-zinc-100 focus:ring-2 focus:ring-emerald-500"
                  />
                  <button 
                    onClick={handleAddCustomTemplate}
                    className="px-4 py-2 bg-slate-100 dark:bg-zinc-800 text-slate-900 dark:text-white text-xs font-bold rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div className="p-4 border-t border-slate-200 dark:border-zinc-800 flex gap-3">
            <button onClick={() => setShowTemplates(false)} className="flex-1 py-2 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-lg text-sm font-semibold hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors">Cancel</button>
            <button onClick={handleSaveTemplates} className="flex-1 py-2 bg-emerald-600 text-white rounded-lg text-sm font-bold hover:bg-emerald-500 transition-colors">Save Templates</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default AutomationCenter;
