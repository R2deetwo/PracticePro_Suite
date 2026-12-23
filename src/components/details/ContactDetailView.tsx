
import React, { useState, useEffect } from 'react';
import { invoiceTotalAmount } from '../../utils/invoiceFinancials';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { Contact, Matter, ModalType, AppMode, User, MatterType, Property, ContactType } from '../../types';
import { useHighlight } from '../../hooks/useHighlight';
import { useAuth } from '../../contexts/AuthContext';
import { whatsappShareUrl } from '../../utils/whatsappShare';
import { addressDisplayLines } from '../../utils/nigeriaAddress';
import { formatNairaWhole } from '../../utils/formatting';
// ROUND 54 (WhatsApp pipeline): ui/ primitives (ADR-0004 — no raw buttons).
import { Button } from '../ui';
import { PlusIcon, EditIcon, TrashIcon, LinkIcon, OfficeBuildingIcon, ChevronRightIcon } from '../../constants';
import { Phone, Mail, MessageCircle, Copy, ClipboardList } from 'lucide-react';
import { copyToClipboard } from '../../utils/clipboard';
import { ExpandablePropertyGroup } from '../sentry/ExpandablePropertyGroup';
// ROUND E (Wave E2): the consolidated resident profile for contact-linked residents.
import { ResidentProfilePanel } from './ResidentProfilePanel';
import { Breadcrumbs } from '../Breadcrumbs';
import { useUI } from '../../contexts/UIContext';
import { useProduct } from '../../contexts/ProductContext';
import { InviteForm } from '../settings/InviteForm';
import { useAloa } from '../../contexts/AloaProvider';
import { AriaChatContext } from '../../types';
import { useMatterState } from '../../contexts/MatterContext';
import { useFinanceState } from '../../contexts/FinanceContext';
import { useCoreState } from '../../contexts/CoreContext';
import { useDataActions } from '../../contexts/DataContext';
import { useDocumentState } from '../../contexts/DocumentContext';
import { useExecutionState } from '../../contexts/ExecutionContext';
import ErrorBoundary from '../ErrorBoundary';

interface ContactDetailViewProps {
  contactId: string;
  onGoBack: () => void;
  openModal: (modalType: ModalType, id?: string | null, context?: any) => void;
  isPane?: boolean;
}

const DetailItem: React.FC<{ label: string, value: React.ReactNode }> = ({ label, value }) => (
  <div className="min-w-0 overflow-hidden">
    <p className="text-xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wider">{label}</p>
    <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white break-words">{value}</p>
  </div>
);

// ─── ActivityTimeline ──────────────────────────────────────────────────────
// Surfaces recent interactions with this contact: matters created, tasks
// assigned, documents shared, messages sent, and ALOA conversations — all
// in a chronological timeline. This is the CRM activity feed.
const ActivityTimeline: React.FC<{ contactId: string; matters: Matter[] }> = ({ contactId, matters }) => {
    const { coreState } = useCoreState();
    const { documentState } = useDocumentState();
    // FIX: invoices live in FinanceContext, not CoreState.
    const { financeState } = useFinanceState();
    // DEFENSIVE: useExecutionState() can return undefined if called outside
    // the provider, or executionState itself could be missing properties.
    // Optional-chain every access so this component never crashes.
    const execCtx = useExecutionState();
    const executionState = execCtx?.executionState ?? { tasks: [], events: [], workflows: [] };

    const events = React.useMemo(() => {
        const items: Array<{ id: string; type: string; title: string; subtitle?: string; timestamp: string; icon: string }> = [];

        // Matters linked to this contact
        matters.forEach(m => {
            items.push({
                id: `matter-${m.id}`,
                type: 'matter',
                title: `Matter: ${m.title}`,
                subtitle: `${m.type || 'General'} · ${m.stage || '—'}`,
                timestamp: m.createdAt || new Date().toISOString(),
                icon: 'M',
            });
        });

        // Tasks for matters belonging to this contact
        const contactMatterIds = new Set(matters.map(m => m.id));
        (executionState?.tasks || []).forEach((t: any) => {
            if (t.matterId && contactMatterIds.has(t.matterId)) {
                items.push({
                    id: `task-${t.id}`,
                    type: 'task',
                    title: `Task: ${t.title}`,
                    subtitle: t.status === 'done' ? 'Completed' : t.status === 'in_progress' ? 'In Progress' : 'To Do',
                    timestamp: t.createdAt || new Date().toISOString(),
                    icon: 'C',
                });
            }
        });

        // Documents for matters belonging to this contact
        (documentState?.documents || []).forEach((d: any) => {
            if (d.matterId && contactMatterIds.has(d.matterId)) {
                items.push({
                    id: `doc-${d.id}`,
                    type: 'document',
                    title: `Document: ${d.title}`,
                    subtitle: d.source === 'upload' ? 'Uploaded' : 'Generated',
                    timestamp: d.dateFiled || d.createdAt || new Date().toISOString(),
                    icon: '📄',
                });
            }
        });

        // Invoices for matters belonging to this contact
        // DEFENSIVE: inv.matter could be undefined, a string, or an object
        // depending on the data source. Guard against all cases.
        (financeState?.invoices || []).forEach((inv: any) => {
            const matterId = typeof inv.matter === 'object' && inv.matter ? inv.matter.id : typeof inv.matter === 'string' ? inv.matter : inv.matterId;
            if (matterId && contactMatterIds.has(matterId)) {
                items.push({
                    id: `invoice-${inv.id}`,
                    type: 'invoice',
                    title: `Invoice: ${inv.invoiceNumber || '—'}`,
                    subtitle: `${inv.status} · ${formatNairaWhole(invoiceTotalAmount(inv))}`,
                    timestamp: inv.issueDate || inv.createdAt || new Date().toISOString(),
                    icon: 'I',
                });
            }
        });

        // Sort by timestamp descending (most recent first)
        return items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()).slice(0, 20);
    }, [matters, executionState?.tasks, documentState?.documents, financeState?.invoices]);

    if (events.length === 0) {
        return (
            <div className="mt-8 pt-6 border-t border-slate-100 dark:border-zinc-700">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wide mb-4 flex items-center gap-2">
                    <span className="w-1 h-4 bg-indigo-500 rounded-full"></span> Activity Timeline
                </h4>
                <p className="text-xs text-slate-400 italic">No activity recorded yet. As you create matters, tasks, and documents for this contact, they will appear here.</p>
            </div>
        );
    }

    return (
        <div className="mt-8 pt-6 border-t border-slate-100 dark:border-zinc-700">
            <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wide mb-4 flex items-center gap-2">
                <span className="w-1 h-4 bg-indigo-500 rounded-full"></span> Activity Timeline
            </h4>
            <div className="space-y-2">
                {events.map(event => (
                    <div key={event.id} className="flex items-start gap-3 p-2.5 rounded-lg hover:bg-slate-50 dark:hover:bg-zinc-700/30 transition-colors">
                        <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-zinc-700 flex items-center justify-center text-sm flex-shrink-0">
                            {event.icon}
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="text-xs font-semibold text-slate-700 dark:text-zinc-200 truncate">{event.title}</p>
                            {event.subtitle && <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-0.5">{event.subtitle}</p>}
                        </div>
                        <span className="text-2xs text-slate-400 flex-shrink-0 whitespace-nowrap">
                            {(() => { try { return new Date(event.timestamp).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }); } catch { return ''; } })()}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
};

type ContactTab = 'overview' | 'matters' | 'properties' | 'relationships' | 'messages';

// ─── ContactMessagesTab ───────────────────────────────────────────────────
// Shows recent interaction history / messages tied to this specific contact.
// Pulls from clientMessages (linked via matterId → matter.clientId === contactId)
// and provides a "Go to conversation" button that navigates to the central
// Messages section.
const ContactMessagesTab: React.FC<{
    contact: Contact;
    matters: Matter[];
    navigateTo: (view: any, id?: string | null, context?: any) => void;
    portalActive: boolean;
}> = ({ contact, matters, navigateTo, portalActive }) => {
    const { coreState } = useCoreState();
    // FIX: clientMessages lives in MatterContext (matterState.clientMessages),
    // NOT CoreState. Reading `(coreState as any).clientMessages` always
    // returned [] — so this tab permanently showed "No messages yet"
    // even when the client had a full conversation history.
    const { matterState } = useMatterState();
    const clientMessages = (matterState as any).clientMessages || [];

    // Filter client messages for matters belonging to this contact
    const contactMatterIds = new Set(matters.map(m => m.id));
    const contactMessages = clientMessages
        .filter((m: any) => contactMatterIds.has(m.matterId))
        .sort((a: any, b: any) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

    const handleMessageContact = () => {
        // Preferred channel resolution (owner brief 2026-12-16 §1): a client
        // with an ACTIVE portal account — or one who has already messaged
        // through the portal — composes on the PORTAL channel by default
        // (free, in-thread, lands in their portal inbox). WhatsApp/email
        // remain the defaults for contacts without portal presence.
        const channel = portalActive || contactMessages.length > 0 ? 'portal' : (contact.phone ? 'whatsapp' : 'email');
        navigateTo('messaging', null, {
            initialTab: 'inbox',
            contactId: contact.id,
            contactName: contact.name,
            composeChannel: channel,
            composeRecipient: channel === 'whatsapp' ? contact.phone : contact.email,
        });
    };

    return (
        <div className="bg-white dark:bg-zinc-800 rounded-lg shadow-sm border border-slate-200 dark:border-zinc-700 p-6">
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h3 className="text-lg font-bold text-slate-800 dark:text-white">Messages & Communication History</h3>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                        Recent interactions with {contact.name}
                    </p>
                </div>
                <button
                    onClick={handleMessageContact}
                    className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg font-semibold text-xs hover:bg-indigo-700 flex items-center gap-2 shadow-sm"
                >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
                    New Message
                </button>
            </div>

            {contactMessages.length > 0 ? (
                <div className="space-y-3">
                    {contactMessages.slice(0, 20).map((msg: any) => {
                        const matter = matters.find(m => m.id === msg.matterId);
                        return (
                            <div
                                key={msg.id || msg._id}
                                className="p-3 rounded-lg border border-slate-200 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-700/30 transition-colors cursor-pointer"
                                onClick={() => navigateTo('messaging', null, {
                                    initialTab: 'inbox',
                                    selectedInboxId: msg.id || msg._id,
                                    selectedInboxType: 'portal',
                                    contactId: contact.id,
                                })}
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-2 mb-1">
                                            <span className={`px-1.5 py-0.5 rounded text-2xs font-bold uppercase ${msg.isRead ? 'bg-slate-100 dark:bg-zinc-700 text-slate-500 dark:text-zinc-400' : 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400'}`}>
                                                {msg.isRead ? 'Read' : 'New'}
                                            </span>
                                            {matter && (
                                                <span className="text-2xs text-slate-400 truncate">{matter.title}</span>
                                            )}
                                        </div>
                                        <p className="text-sm text-slate-700 dark:text-zinc-200 line-clamp-2">{msg.content}</p>
                                        <p className="text-2xs text-slate-400 mt-1">
                                            {(() => { try { return msg.timestamp ? new Date(msg.timestamp).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''; } catch { return ''; } })()}
                                        </p>
                                    </div>
                                    <button
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            navigateTo('messaging', null, {
                                                initialTab: 'inbox',
                                                selectedInboxId: msg.id || msg._id,
                                                selectedInboxType: 'portal',
                                                contactId: contact.id,
                                            });
                                        }}
                                        className="flex-shrink-0 text-2xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                                    >
                                        Go to conversation →
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className="text-center py-12">
                    <div className="w-16 h-16 bg-slate-100 dark:bg-zinc-700 rounded-full flex items-center justify-center mx-auto mb-4">
                        <svg className="w-8 h-8 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
                    </div>
                    <p className="text-sm font-medium text-slate-600 dark:text-zinc-300">No messages yet</p>
                    <p className="text-xs text-slate-400 mt-1 mb-4">
                        Start a conversation with {contact.name} via {contact.phone ? 'WhatsApp' : 'email'}
                    </p>
                    <button
                        onClick={handleMessageContact}
                        className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-semibold text-xs hover:bg-indigo-700 inline-flex items-center gap-2"
                    >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                        Send First Message
                    </button>
                </div>
            )}
        </div>
    );
};

// ─── ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline): the one-click ─────
// WhatsApp opt-in / start-chat row. Opt-in stamps the record (whatsappOptIn +
// whatsappOptInAt), lifts any STOP opt-out ledger row, and — when the firm's
// welcome_optin_handshake template is APPROVED — sends the handshake message;
// unapproved never sends (the reason is surfaced). Start Chat opens the wa.me
// thread. Opt-out (explicit) lands the ledger row every gate honours.
const WhatsAppOptInRow: React.FC<{ contact: Contact }> = ({ contact }) => {
  const { currentUser, bearerToken } = useAuth();
  const { addToast } = useUI();
  const optInMutation = useMutation(api.whatsappOptIn.setContactWhatsAppOptIn);
  const handshakeMutation = useAction(api.whatsappOptIn.sendWhatsAppOptInHandshake);
  const [busy, setBusy] = useState<'in' | 'out' | null>(null);
  const authArgs = currentUser?.email && bearerToken
    ? { sessionToken: bearerToken, userEmail: currentUser.email }
    : null;
  const record = contact as Contact & {
    whatsappOptIn?: boolean | null;
    whatsappOptInAt?: string | null;
    whatsappNumber?: string | null;
  };
  const optedIn = record.whatsappOptIn === true;
  const optedOut = record.whatsappOptIn === false;
  const chatNumber = record.whatsappNumber || contact.phone;

  const handleOptIn = async () => {
    if (!authArgs) { addToast('Sign in to opt this record in.', { type: 'error' }); return; }
    setBusy('in');
    try {
      await optInMutation({ ...authArgs, contactId: (contact as any).id || (contact as any)._id, optIn: true });
      const hs = await handshakeMutation({ ...authArgs, contactId: (contact as any).id || (contact as any)._id }).catch((e: any) => ({ sent: false, reason: e?.message }));
      addToast(
        hs?.sent
          ? 'WhatsApp opt-in recorded — the welcome handshake was sent.'
          : `WhatsApp opt-in recorded.${hs?.reason ? ` Handshake not sent: ${hs.reason}` : ''}`,
        { type: hs?.sent ? 'success' : 'info', duration: 7000 },
      );
    } catch (e: any) {
      addToast(e?.message || 'Could not record the opt-in.', { type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleOptOut = async () => {
    if (!authArgs) { addToast('Sign in to opt this record out.', { type: 'error' }); return; }
    setBusy('out');
    try {
      await optInMutation({ ...authArgs, contactId: (contact as any).id || (contact as any)._id, optIn: false });
      addToast('Opted out of WhatsApp — reminders will use the email fallback instead.', { type: 'success' });
    } catch (e: any) {
      addToast(e?.message || 'Could not record the opt-out.', { type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50/60 dark:bg-zinc-800/30 p-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider flex items-center gap-1.5">
            WhatsApp
            <span className={`text-2xs font-black uppercase px-1.5 py-0.5 rounded ${
              optedIn ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
              : optedOut ? 'bg-rose-500/20 text-rose-600 dark:text-rose-400'
              : 'bg-slate-400/20 text-slate-500'}`}>
              {optedIn ? 'Opted in' : optedOut ? 'Opted out' : 'Not opted in'}
            </span>
          </p>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
            {optedIn && record.whatsappOptInAt
              ? `Opted in ${new Date(record.whatsappOptInAt).toLocaleDateString('en-GB')}`
              : 'STOP replies opt out automatically; START opts back in.'}
            {record.whatsappNumber ? ` · ${record.whatsappNumber}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {chatNumber ? (
            <a
              href={whatsappShareUrl(chatNumber, `Hello ${contact.name || ''}, this is a message from your firm regarding your matter.`)}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg text-2xs font-black uppercase tracking-widest bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
              title="Open this WhatsApp thread"
            >
              Start Chat
            </a>
          ) : null}
          {!optedIn ? (
            <Button
              variant="bare"
              disabled={busy !== null || !chatNumber}
              onClick={() => void handleOptIn()}
              className="px-3 py-1.5 rounded-lg text-2xs font-black uppercase tracking-widest bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 disabled:pointer-events-none transition-colors"
            >
              {busy === 'in' ? 'Opting in…' : 'WhatsApp Opt-In'}
            </Button>
          ) : (
            <Button
              variant="bare"
              disabled={busy !== null}
              onClick={() => void handleOptOut()}
              className="px-3 py-1.5 rounded-lg text-2xs font-black uppercase tracking-widest bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-300 dark:hover:bg-zinc-600 disabled:opacity-50 disabled:pointer-events-none transition-colors"
            >
              {busy === 'out' ? 'Opting out…' : 'Opt Out'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

// ─── CONTACTS TOOLKIT (rebuilt): one-tap quick actions on the client ────
// copy phone / email / address / full details, call (tel:), email (mailto:)
// and WhatsApp (wa.me via the shared normaliser). Every action is HIDDEN —
// not merely disabled — when the data it needs is missing.
const QuickActionsRow: React.FC<{ contact: Contact }> = ({ contact }) => {
  const { addToast } = useUI();

  const copy = async (value: string | undefined, label: string) => {
    const ok = await copyToClipboard(value);
    addToast(ok ? `${label} copied.` : `Could not copy the ${label.toLowerCase()}.`, { type: ok ? 'success' : 'error' });
  };

  // Composed multi-line card — only the fields that actually hold data.
  const cardLines: string[] = [];
  if (contact.name) cardLines.push(`Name: ${contact.name}`);
  if (contact.category) cardLines.push(`Category: ${contact.category}`);
  if (contact.companyName) cardLines.push(`Company: ${contact.companyName}`);
  if (contact.jobTitle) cardLines.push(`Title: ${contact.jobTitle}`);
  if (contact.phone) cardLines.push(`Phone: ${contact.phone}`);
  if ((contact as any).whatsappNumber) cardLines.push(`WhatsApp: ${(contact as any).whatsappNumber}`);
  if (contact.email) cardLines.push(`Email: ${contact.email}`);
  if (contact.address) cardLines.push(`Address: ${contact.address}`);
  if (contact.website) cardLines.push(`Website: ${contact.website}`);
  if (contact.notes) cardLines.push(`Notes: ${contact.notes}`);
  const contactCard = cardLines.join('\n');

  const whatsappNumber = (contact as any).whatsappNumber || contact.phone || '';
  const whatsappHref = whatsappNumber
    ? whatsappShareUrl(whatsappNumber, `Hello ${contact.name || ''}, `)
    : null;

  if (!contact.phone && !contact.email && !contact.address && !contactCard) return null;

  const linkClass =
    'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-600 bg-white dark:bg-zinc-700 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-600 transition-colors shadow-sm';

  return (
    <div className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50/60 dark:bg-zinc-800/30 p-3">
      <p className="text-xs font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider mb-2">Quick actions</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {contact.phone && (
          <a href={`tel:${contact.phone.replace(/\s+/g, '')}`} className={linkClass} title={`Call ${contact.phone}`}>
            <Phone className="w-3.5 h-3.5" aria-hidden="true" /> Call
          </a>
        )}
        {whatsappHref && (
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className={`${linkClass} border-emerald-200 dark:border-emerald-900/40 text-emerald-700 dark:text-emerald-400`}
            title="Open WhatsApp chat"
          >
            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" /> WhatsApp
          </a>
        )}
        {contact.email && (
          <a href={`mailto:${contact.email}`} className={linkClass} title={`Email ${contact.email}`}>
            <Mail className="w-3.5 h-3.5" aria-hidden="true" /> Email
          </a>
        )}
        {contact.phone && (
          <Button type="button" variant="secondary" size="sm" icon={Copy} onClick={() => void copy(contact.phone, 'Phone number')}>
            Copy phone
          </Button>
        )}
        {contact.email && (
          <Button type="button" variant="secondary" size="sm" icon={Copy} onClick={() => void copy(contact.email, 'Email')}>
            Copy email
          </Button>
        )}
        {contact.address && (
          <Button type="button" variant="secondary" size="sm" icon={Copy} onClick={() => void copy(contact.address, 'Address')}>
            Copy address
          </Button>
        )}
        {cardLines.length > 0 && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={ClipboardList}
            onClick={() => void copy(contactCard, 'Contact card')}
          >
            Copy contact card
          </Button>
        )}
      </div>
    </div>
  );
};

const ContactDetailViewContent: React.FC<ContactDetailViewProps> = ({ contactId, onGoBack, openModal, isPane }) => {
  const containerRef = React.useRef<HTMLDivElement>(null);
  useHighlight(containerRef, 'contactDetail');
  const { navigateTo, addToast } = useUI();
  const { openWithContext } = useAloa();
  const { currentUser, bearerToken } = useAuth();
  const { matterState } = useMatterState();
  const { coreState } = useCoreState();
  const { documentState } = useDocumentState();
  // FIX: invoices live in FinanceContext — coreState.invoices is undefined,
  // so invoice activity never appeared in the contact activity timeline.
  const { financeState } = useFinanceState();
  const dataHandlers = useDataActions();
  
  const contact = matterState.contacts.find(c => c.id === contactId);
  const matters = matterState.matters.filter(m => m.clientId === contactId);
  const users = coreState.users;

  // Merge standalone properties with legacy nested properties
  const standaloneProperties = (coreState.properties || []).filter(p => p.contactId === contactId);
  const legacyProperties = contact?.properties || [];
  const allProperties = [...standaloneProperties, ...legacyProperties];

  // SOFT DELETE (Aug 2026): Use softDeleteContact mutation instead of
  // deleteItem('contacts', ...). The soft-delete sets isArchived=true so the
  // contact is hidden from active lists but NOT removed from the database —
  // matters/properties that reference this contact continue to resolve,
  // preventing the "Unknown Client" orphan scenario.
  // If the contact has zero matters/properties, we fall back to hard delete
  // (deleteItem will succeed because the FK guard finds no references).
  const softDeleteContactMutation = useMutation(api.myFunctions.softDeleteContact);
  const restoreContactMutation = useMutation(api.myFunctions.restoreContact);
  
  const onViewMatterDetails = (id: string) => navigateTo('matterDetail', id);
  
  const hasRealEstateMatters = matters.some(m => m.type === MatterType.RealEstate);
  const [activeTab, setActiveTab] = useState<ContactTab>('overview');
  // UX-41 (Phase 1): the Properties tab is now visible to every
  // property-capable firm (Atrium and Komplete) even when the contact has
  // no property yet — that empty tab IS the natural starting point of the
  // "link a matter and a tenancy" bridge. Vega-only firms still see it
  // only when there is real-estate data to show.
  const { hasPropertyFeatures } = useProduct();
  // UX-24: portal invite directly from the contact — previously the ONLY
  // invite entry point was Settings > Portal Access; staff had to know the
  // path to give a client portal access. The form prefills this contact's
  // identity; legal-capable firms invite to the client portal, property-only
  // firms to the resident portal (the same split PortalAccessSettings makes).
  const { hasLegalFeatures } = useProduct();
  const invitePortalType: 'client' | 'resident' = hasLegalFeatures ? 'client' : 'resident';
  const [showInviteForm, setShowInviteForm] = useState(false);
  // ── PORTAL STATE (owner brief 2026-12-16 §1): has THIS contact already
  // accepted/activated their portal account? Two sources agree:
  //   • contact.userId — stamped by the invite-acceptance flow
  //     (setupPortalPassword → linkPortalUserToContact);
  //   • an 'accepted' portal invite matching their email (the same source
  //     Settings → Portal Access uses for its "Active" badge).
  // When either holds, the "Invite to Portal" button hides and an active
  // portal status indicator takes its place.
  const portalFirmId = (coreState.firmDetails as any)?.id || (currentUser as any)?.firmId || '';
  const portalInvites = useQuery(
    api.portals.getPortalInvitesByFirm,
    portalFirmId && bearerToken
      ? { firmId: portalFirmId, sessionToken: bearerToken ?? undefined, userEmail: currentUser?.email || undefined }
      : 'skip'
  ) as any[] | undefined;
  const contactEmailLower = String(contact?.email || '').toLowerCase().trim();
  const hasActivePortalAccount = Boolean(
    (contact as any)?.userId ||
    (contactEmailLower &&
      (portalInvites || []).some(
        (inv: any) =>
          String(inv.inviteeEmail || '').toLowerCase().trim() === contactEmailLower &&
          inv.status === 'accepted'
      ))
  );
  const showPropertiesTab = hasPropertyFeatures || hasRealEstateMatters || allProperties.length > 0;

  // Reset active tab if the current tab's render condition becomes false
  useEffect(() => {
      if (activeTab === 'properties' && !showPropertiesTab) {
          setActiveTab('overview');
      }
  }, [activeTab, showPropertiesTab]);

  if (!contact) {
      return <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8"><p className="text-lg font-medium">Contact not found</p></div>;
  }
  
  const handleDeleteProperty = (property: Property) => {
    openModal('deleteConfirmation', property.id, {
        title: 'Delete Property?',
        message: `Are you sure you want to delete the property at "${property.address}"? This will also remove it from any linked matters.`,
        onConfirm: () => {
            const isStandalone = (coreState.properties || []).some(p => p.id === property.id);
            if (isStandalone) {
                dataHandlers.handleDeleteProperty(property.id, property.address);
            } else {
                const remaining = (contact.properties || []).filter(p => p.id !== property.id);
                dataHandlers.onUpdateContactProperties(contact.id, remaining);
            }
        }
    });
  };

  const renderTabContent = () => {
    switch (activeTab) {
        case 'matters':
            return (
                <div className="bg-white dark:bg-zinc-800 rounded-lg shadow-sm border border-slate-200 dark:border-zinc-700 p-6">
                    <div className="flex justify-between items-center mb-6">
                        <h3 className="text-lg font-bold text-slate-800 dark:text-white">Associated Matters</h3>
                        <button 
                            onClick={() => openModal('linkMatterToContact', contact.id)}
                            className="px-3 py-1.5 bg-white dark:bg-zinc-700 text-slate-700 dark:text-zinc-200 rounded-lg font-semibold text-xs border border-slate-200 dark:border-zinc-600 hover:bg-slate-50 dark:hover:bg-zinc-600 flex items-center gap-2 shadow-sm"
                        >
                            <LinkIcon className="w-3.5 h-3.5"/> Link Existing
                        </button>
                    </div>
                    {matters.length > 0 ? (
                        <ul className="space-y-3">
                            {matters.map(matter => (
                                <li key={matter.id} onClick={() => onViewMatterDetails(matter.id)} className="p-4 bg-slate-50 dark:bg-zinc-700/30 rounded-lg cursor-pointer hover:bg-slate-100 dark:hover:bg-zinc-700 border border-slate-100 dark:border-zinc-700 transition-all group">
                                    <div className="flex justify-between items-center">
                                        <div>
                                            <p className="font-bold text-sm text-slate-800 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">{matter.title}</p>
                                            <p className="text-xs text-slate-500 dark:text-dim-400 mt-1">{matter.suitNumber || 'No Suit Number'}</p>
                                        </div>
                                        <span className={`px-2.5 py-1 text-2xs font-bold uppercase tracking-wide rounded-full ${matter.status === 'Active' ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-slate-200 text-slate-600'}`}>
                                            {matter.status}
                                        </span>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <div className="text-center py-12 border-2 border-dashed border-slate-200 dark:border-zinc-700 rounded-lg">
                            <p className="text-sm text-slate-500">No matters linked.</p>
                        </div>
                    )}
                </div>
            );
        case 'properties':
            return (
                <div className="bg-white dark:bg-zinc-800 rounded-lg shadow-sm border border-slate-200 dark:border-zinc-700 p-6">
                    <div className="flex justify-between items-center mb-6">
                        <h3 className="text-lg font-bold text-slate-800 dark:text-white">Property Portfolio</h3>
                        <button onClick={() => openModal('newProperty', contact.id)} className="px-3 py-1.5 bg-primary-600 text-white rounded-lg font-bold text-xs hover:bg-primary-700 flex items-center gap-2 shadow-sm transition-colors">
                            <PlusIcon className="w-3.5 h-3.5"/> Add Property
                        </button>
                    </div>
                    {allProperties.length > 0 ? (
                         <div className="space-y-3">
                            {(() => {
                                const grouped = allProperties.reduce((acc, prop) => {
                                    const key = prop.address || prop.id;
                                    if (!acc[key]) acc[key] = [];
                                    acc[key].push(prop);
                                    return acc;
                                }, {} as Record<string, Property[]>);

                                return Object.entries(grouped).map(([address, units]) => (
                                    <ExpandablePropertyGroup
                                        key={address}
                                        address={address}
                                        units={units}
                                        onUnitClick={(id) => navigateTo('propertyDetail', id, { tab: 'units', targetUnit: id, highlight: id })}
                                        onEditClick={(id) => openModal('editProperty', id, { contactId: contact.id })}
                                        onDeleteClick={(prop) => handleDeleteProperty(prop)}
                                    />
                                ));
                            })()}
                        </div>
                    ) : (
                        <div className="text-center py-12 border-2 border-dashed border-slate-200 dark:border-zinc-700 rounded-lg">
                            <OfficeBuildingIcon className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                            <p className="text-sm text-slate-500">No properties recorded yet.</p>
                            <p className="text-xs text-slate-400 mt-1">Use “Add Property” above to record this contact's first property.</p>
                        </div>
                    )}

                    {/* ROUND E (Wave E2): the consolidated resident profile —
                        rendered only when this contact is/was a resident on the
                        tenancy ledger; the panel hides itself otherwise, so
                        non-resident contacts see no empty section. */}
                    <div className="mt-6">
                        <ResidentProfilePanel
                            firmId={coreState.firmDetails?.id || (currentUser as any)?.firmId || ''}
                            contactId={contact.id}
                            contactName={contact.name}
                            contactEmail={contact.email}
                            contactPhone={contact.phone}
                        />
                    </div>
                </div>
            );
        case 'relationships':
            return (
                <div className="bg-white dark:bg-zinc-800 rounded-lg shadow-sm border border-slate-200 dark:border-zinc-700 p-6">
                    <div className="flex justify-between items-center mb-6">
                        <h3 className="text-lg font-bold text-slate-800 dark:text-white">Relationship Map</h3>
                    </div>
                    <div className="flex flex-col items-center py-12 relative">
                        {/* Central Node */}
                        <div className="bg-primary-600 text-white font-bold py-3 px-6 rounded-2xl shadow-lg z-10 text-center">
                            {contact.name}
                            <div className="text-xs font-medium text-primary-100">{contact.category}</div>
                        </div>

                        {/* Line downwards */}
                        {matters.length > 0 && (
                            <>
                                <div className="w-0.5 h-10 bg-slate-300 dark:bg-zinc-600 z-0"></div>
                                <div className="w-full max-w-2xl h-0.5 bg-slate-300 dark:bg-zinc-600 z-0"></div>
                                <div className="flex justify-between w-full max-w-2xl mt-0">
                                    {matters.map(m => (
                                        <div key={m.id} className="flex flex-col items-center">
                                            <div className="w-0.5 h-6 bg-slate-300 dark:bg-zinc-600 z-0"></div>
                                            <div onClick={() => onViewMatterDetails(m.id)} className="bg-slate-50 dark:bg-zinc-700/50 border border-slate-200 dark:border-zinc-600 text-slate-800 dark:text-zinc-200 font-bold py-2 px-4 rounded-lg shadow-sm text-xs text-center cursor-pointer hover:border-primary-400 hover:shadow-md transition-all max-w-[120px]">
                                                {m.title}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}
                        {matters.length === 0 && (
                             <p className="text-sm text-slate-500 mt-6">No linked matters to map.</p>
                        )}
                    </div>
                </div>
            );
        case 'messages':
            return <ContactMessagesTab contact={contact} matters={matters} navigateTo={navigateTo} portalActive={hasActivePortalAccount} />;
        case 'overview':
        default:
             return (
                <div className="bg-white dark:bg-zinc-800 rounded-lg shadow-sm border border-slate-200 dark:border-zinc-700 p-6 overflow-hidden">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-y-4 gap-x-6">
                        {/* ROUND 54 (owner fix 2026-12-07): the overview card's
                            EMAIL/PHONE columns used to collide — a long email
                            pushed past its column and rode over the Phone
                            value. Every column now carries min-w-0 + the
                            card overflow-hidden, values break (emails
                            break-all, everything else break-words), and the
                            full value rides along as a title tooltip. */}
                        <div className="min-w-0 overflow-hidden">
                            <p className="text-xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wider">Email</p>
                            <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white break-all" title={contact.email || undefined}>
                                {contact.email ? (
                                    <a href={`mailto:${contact.email}`} title={contact.email} className="text-primary-600 hover:underline break-all">{contact.email}</a>
                                ) : 'N/A'}
                            </p>
                        </div>
                        <div className="min-w-0 overflow-hidden">
                            <p className="text-xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wider">Phone</p>
                            <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white break-words" title={contact.phone || undefined}>{contact.phone || 'N/A'}</p>
                        </div>
                        {/* ── ROUND 54 (owner spec 2026-12-07, WhatsApp pipeline):
                            the one-click WhatsApp opt-in / Start Chat row on the
                            CLIENT record. Opt-in stamps the record, lifts any
                            STOP opt-out and (when the firm's welcome template is
                            approved) sends the handshake; Start Chat opens the
                            wa.me thread in one tap. */}
                        <div className="col-span-full">
                            <WhatsAppOptInRow contact={contact} />
                        </div>
                        {/* CONTACTS TOOLKIT (rebuilt): one-tap copy/call/email/
                            WhatsApp actions for this contact. */}
                        <div className="col-span-full">
                            <QuickActionsRow contact={contact} />
                        </div>
                        <DetailItem label="Category" value={<span className="px-2 py-0.5 bg-slate-100 dark:bg-zinc-700 rounded text-xs font-semibold">{contact.category}</span>} />
                        <div className="col-span-full">
                             <DetailItem label="Address" value={<div className="whitespace-pre-wrap">{addressDisplayLines(contact.address) || 'N/A'}</div>} />
                        </div>
                        
                        {(contact.identificationNumber || contact.taxId) && (
                            <div className="col-span-full pt-4 border-t border-slate-100 dark:border-zinc-700 mt-2">
                                <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wide mb-4 flex items-center gap-2">
                                    <span className="w-1 h-4 bg-primary-500 rounded-full"></span> KYC Details
                                </h4>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                     {contact.contactType === ContactType.Company ? (
                                         <>
                                            <DetailItem label="RC Number" value={contact.identificationNumber || 'N/A'} />
                                            <DetailItem label="Date of Incorp." value={contact.dateOfBirth ? new Date(contact.dateOfBirth).toLocaleDateString('en-GB') : 'N/A'} />
                                         </>
                                     ) : (
                                         <>
                                            <DetailItem label="ID Number" value={contact.identificationNumber || 'N/A'} />
                                            <DetailItem label="Date of Birth" value={contact.dateOfBirth ? new Date(contact.dateOfBirth).toLocaleDateString('en-GB') : 'N/A'} />
                                            <DetailItem label="Next of Kin" value={contact.nextOfKin || 'N/A'} />
                                         </>
                                     )}
                                     <DetailItem label="Tax ID (TIN)" value={contact.taxId || 'N/A'} />
                                </div>
                            </div>
                        )}
                    </div>

                    {(contact.jobTitle || contact.companyName || contact.website || contact.notes) && (
                        <div className="mt-8 pt-6 border-t border-slate-100 dark:border-zinc-700">
                             <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wide mb-4 flex items-center gap-2">
                                    <span className="w-1 h-4 bg-slate-400 rounded-full"></span> Additional Info
                            </h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {contact.jobTitle && <DetailItem label="Job Title" value={contact.jobTitle} />}
                                {contact.companyName && <DetailItem label="Company" value={contact.companyName} />}
                                {contact.website && <DetailItem label="Website" value={<a href={contact.website} target="_blank" rel="noopener noreferrer" className="text-primary-600 hover:underline truncate block">{contact.website}</a>} />}
                                {contact.notes && <div className="md:col-span-2"><DetailItem label="Notes" value={<div className="prose prose-sm dark:prose-invert max-w-none whitespace-pre-wrap bg-slate-50 dark:bg-zinc-900/50 p-3 rounded-lg border border-slate-100 dark:border-zinc-700/50 text-slate-600">{contact.notes}</div>} /></div>}
                            </div>
                        </div>
                    )}

                    {/* Activity Timeline — surfaces recent interactions with this contact */}
                    <ActivityTimeline contactId={contactId} matters={matters} />
                </div>
            );
    }
  };

  return (
    <div data-item-id={contact.id} ref={containerRef} className="h-full flex flex-col">
      {/* Header */}
      <div className="flex-shrink-0 px-6 py-4 bg-white dark:bg-zinc-800 border-b border-slate-200 dark:border-zinc-700 flex justify-between items-center">
        <div className="flex items-center gap-4">
            <button onClick={onGoBack} className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-300 transition-colors">
                 <ChevronRightIcon className="w-5 h-5 rotate-180" />
            </button>
            <div>
                 <h2 className="text-xl font-bold text-slate-900 dark:text-white leading-none">{contact.name}</h2>
                 <p className="text-xs text-slate-500 mt-1">{contact.contactType}</p>
            </div>
        </div>
        {/* Action buttons — arranged left-to-right in priority order.
            Removed "Ask ALOA" per user request (not needed here).
            Remaining: Message (primary), Edit Contact (primary),
            Merge Contact (secondary), Delete (destructive).
            Uses flex-wrap so on narrow/portrait screens the buttons
            flow to a second row instead of overflowing horizontally. */}
        <div className="flex gap-1.5 flex-wrap justify-end">
            <button
                onClick={() => {
                    // Navigate to Messages with this contact pre-selected.
                    // Channel resolution (owner brief 2026-12-16 §1): an
                    // ACTIVE portal account composes on the Portal channel
                    // by default (free, in-thread, lands in their portal
                    // inbox); otherwise WhatsApp if a valid phone exists,
                    // otherwise Email. If NEITHER exists, the Message modal
                    // will handle showing an empty-state.
                    const channel = hasActivePortalAccount ? 'portal' : (contact.phone ? 'whatsapp' : 'email');
                    navigateTo('messaging', null, {
                        initialTab: 'inbox',
                        contactId: contact.id,
                        contactName: contact.name,
                        composeChannel: channel,
                        composeRecipient: channel === 'whatsapp' ? contact.phone : contact.email,
                    });
                }}
                className="px-3 py-1.5 bg-indigo-600 border border-indigo-600 text-white rounded-lg text-xs font-bold hover:bg-indigo-700 transition-colors shadow-sm flex items-center gap-1.5"
                title="Send a message to this contact"
            >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
                Message
            </button>
            {/* ── PORTAL STATE (owner brief 2026-12-16 §1): once the contact
                has ACCEPTED/activated their portal account, "Invite to
                Portal" is replaced by a green active-portal indicator —
                re-inviting an activated account is a dead end. */}
            {hasActivePortalAccount ? (
                <span
                    className="px-3 py-1.5 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm"
                    title={`${contact.name} has an active ${invitePortalType === 'client' ? 'client' : 'resident'} portal account — they already sign in with their own password`}
                >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    Portal Active
                </span>
            ) : (
                <button
                    onClick={() => setShowInviteForm(v => !v)}
                    className="px-3 py-1.5 bg-white dark:bg-zinc-700 border border-primary-500/60 text-primary-600 dark:text-primary-400 rounded-lg text-xs font-bold hover:bg-primary-50 dark:hover:bg-primary-900/20 transition-colors shadow-sm flex items-center gap-1.5"
                    title={`Invite ${contact.name} to the ${invitePortalType === 'client' ? 'client' : 'resident'} portal`}
                >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>
                    {showInviteForm ? 'Close Invite' : 'Invite to Portal'}
                </button>
            )}
            <button
                onClick={() => openModal('editContact', contact.id)}
                className="px-3 py-1.5 bg-primary-600 border border-primary-600 text-white rounded-lg text-xs font-bold hover:bg-primary-700 transition-colors shadow-sm flex items-center gap-1.5"
            >
                <EditIcon className="w-3.5 h-3.5" /> Edit
            </button>
            <button
                onClick={() => openModal('mergeContact', contact.id)}
                className="px-3 py-1.5 bg-white dark:bg-zinc-700 border border-slate-300 dark:border-zinc-600 text-slate-700 dark:text-zinc-200 rounded-lg text-xs font-bold hover:bg-slate-50 dark:hover:bg-zinc-600 transition-colors shadow-sm flex items-center gap-1.5"
            >
                <LinkIcon className="w-3.5 h-3.5" /> Merge
            </button>
            <button
                onClick={async () => {
                    // SOFT-DELETE FLOW (Aug 2026): If the contact has any matters
                    // or properties referencing it, use softDeleteContact to
                    // archive it (preserves references so no "Unknown Client"
                    // orphans). If zero references, fall back to hard delete.
                    const refCount = matters.length + allProperties.length;
                    if (refCount > 0) {
                        openModal('deleteConfirmation', contact.id, {
                            title: 'Archive Contact?',
                            message: (
                                <div className="space-y-2">
                                    <p>
                                        <span className="font-semibold">"{contact.name}"</span> is linked to
                                        {' '}<span className="font-bold text-rose-600 dark:text-rose-400">{refCount} record{refCount === 1 ? '' : 's'}</span>
                                        {' '}({matters.length} matter{matters.length === 1 ? '' : 's'}, {allProperties.length} propert{allProperties.length === 1 ? 'y' : 'ies'}).
                                    </p>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                                        The contact will be archived — hidden from your active contact list, but their matters/properties keep working.
                                        You can restore the contact at any time from the archive.
                                    </p>
                                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                                        Hard-delete is blocked to prevent the "Unknown Client" issue you've seen before.
                                    </p>
                                </div>
                            ),
                            confirmText: 'Archive Contact',
                            confirmButtonClass: 'bg-amber-600 hover:bg-amber-700',
                            onConfirm: async () => {
                                try {
                                    await softDeleteContactMutation({
                                        contactId: contact.id,
                                        userEmail: currentUser?.email, sessionToken: (bearerToken ?? undefined),
                                    });
                                    addToast(`${contact.name} archived. Matters are unaffected.`, { type: 'success' });
                                    onGoBack();
                                } catch (e: any) {
                                    addToast(e?.message || 'Failed to archive contact.', { type: 'error' });
                                }
                            }
                        });
                    } else {
                        // No references — safe to hard-delete.
                        openModal('deleteConfirmation', contact.id, {
                            title: 'Delete Contact?',
                            message: `Are you sure you want to permanently delete "${contact.name}"? This contact has no associated matters or properties, so it's safe to remove.`,
                            confirmText: 'Delete',
                            confirmButtonClass: 'bg-red-600 hover:bg-red-700',
                            onConfirm: async () => {
                                try {
                                    await dataHandlers.deleteItem('contacts', contact.id, contact.name);
                                    onGoBack();
                                } catch (e: any) {
                                    // The FK guard in deleteItem may still block if
                                    // references exist that we didn't detect locally
                                    // (race condition). Show the error.
                                    addToast(e?.message || 'Failed to delete contact.', { type: 'error' });
                                }
                            }
                        });
                    }
                }}
                className="px-3 py-1.5 bg-white dark:bg-zinc-800 border border-rose-200 dark:border-rose-900/30 text-rose-600 dark:text-rose-400 rounded-lg text-xs font-bold hover:bg-rose-50 dark:hover:bg-rose-900/20 transition-colors shadow-sm flex items-center gap-1.5"
            >
                <TrashIcon className="w-3.5 h-3.5" /> Delete
            </button>
        </div>
      </div>

      {/* UX-24: the portal invite, opened from the contact's own header.
          Same InviteForm as Settings > Portal Access (one composer, one
          security firewall), prefilled with this contact's identity. */}
      {showInviteForm && (
        <div className="flex-shrink-0 px-6 py-4 bg-primary-50/50 dark:bg-primary-900/10 border-b border-primary-100 dark:border-primary-900/30">
            <InviteForm
                firmId={(coreState.firmDetails as any)?.id || (currentUser as any)?.firmId || ''}
                inviterId={(currentUser as any)?.id || ''}
                portalType={invitePortalType}
                onSent={() => setShowInviteForm(false)}
                onCancel={() => setShowInviteForm(false)}
                initialEmail={contact.email || ''}
                initialName={contact.name || ''}
                initialPhone={contact.phone || ''}
            />
        </div>
      )}
      
      {/* Tabs */}
      <div className="flex-shrink-0 px-6 border-b border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800">
            <nav className="-mb-px flex space-x-6 overflow-x-auto no-scrollbar whitespace-nowrap">
                <button onClick={() => setActiveTab('overview')} className={`flex-shrink-0 py-3 px-1 border-b-2 font-semibold text-sm transition-colors ${activeTab === 'overview' ? 'border-primary-500 text-primary-600 dark:text-primary-400' : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400'}`}>Overview</button>
                <button onClick={() => setActiveTab('matters')} className={`flex-shrink-0 py-3 px-1 border-b-2 font-semibold text-sm transition-colors ${activeTab === 'matters' ? 'border-primary-500 text-primary-600 dark:text-primary-400' : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400'}`}>Matters ({matters.length})</button>
                {showPropertiesTab && (
                    <button onClick={() => setActiveTab('properties')} className={`flex-shrink-0 py-3 px-1 border-b-2 font-semibold text-sm transition-colors ${activeTab === 'properties' ? 'border-primary-500 text-primary-600 dark:text-primary-400' : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400'}`}>
                        Properties ({new Set(allProperties.map(p => p.address)).size}) {allProperties.length > 1 && <span className="text-2xs opacity-60 ml-1 font-bold">• {allProperties.length} Units</span>}
                    </button>
                )}
                <button onClick={() => setActiveTab('messages')} className={`flex-shrink-0 py-3 px-1 border-b-2 font-semibold text-sm transition-colors ${activeTab === 'messages' ? 'border-primary-500 text-primary-600 dark:text-primary-400' : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400'}`}>Messages</button>
                <button onClick={() => setActiveTab('relationships')} className={`flex-shrink-0 py-3 px-1 border-b-2 font-semibold text-sm transition-colors ${activeTab === 'relationships' ? 'border-primary-500 text-primary-600 dark:text-primary-400' : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-zinc-400'}`}>Relationship Map</button>
            </nav>
        </div>

        <div className="flex-grow overflow-y-auto p-6 custom-scrollbar bg-slate-50 dark:bg-zinc-900">
             <div className="max-w-5xl mx-auto">
                {/* Wrap tab content in its own ErrorBoundary so a crash in
                    one tab (e.g. ActivityTimeline hitting unexpected data)
                    doesn't kill the entire contact detail page. The user
                    can still see the header, switch tabs, and use other
                    functionality. The error is logged to console for
                    debugging. */}
                <ErrorBoundary>
                    {renderTabContent()}
                </ErrorBoundary>
             </div>
        </div>
      
    </div>
  );
};

export const ContactDetailView: React.FC<ContactDetailViewProps> = (props) => (
    <ErrorBoundary>
        <ContactDetailViewContent {...props} />
    </ErrorBoundary>
);
