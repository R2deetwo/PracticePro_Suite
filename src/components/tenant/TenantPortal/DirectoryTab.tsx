/**
 * DirectoryTab — the Residents' Portal Estate Directory
 * (owner brief §2.2, 2026-12-16).
 *
 * "Residents immediately know WHO to contact and FOR WHAT": the estate's
 * assigned PM / FM / CSO / gatehouse / maintenance contacts, each with a
 * one-tap Call and WhatsApp action and a plain line on what they handle.
 *
 * DATA BOUNDARY (owner brief §2: "keeping private internal-only notes/staff
 * records strictly hidden"): this tab renders ONLY the projected fields the
 * backend returns (name, role, phone, WhatsApp, email, duty hours) for rows
 * the firm explicitly flagged showInResidentDirectory, for the resident's
 * OWN estate (portals.getResidentEstateDirectory enforces residency and the
 * projection server-side). Nothing else from the contact record is readable
 * here — not notes, not matters, not account data.
 *
 * Design: the portal's card language — emerald accents, quiet rows, one
 * action pair per row — no heavy containers, no stacked buttons.
 */
import React from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import { Skeleton } from '../../ui/Skeleton';
import { Phone, MessageCircle } from 'lucide-react';
// The wa.me handoff audit: EVERY WhatsApp deep link in src/ is built through
// the shared builder (Nigerian normalisation + no inline wa.me strings).
import { whatsappShareUrl } from '../../../utils/whatsappShare';

interface DirectoryTabProps {
  effectiveFirmId: string;
  propertyId: string;
  sessionToken?: string;
  email?: string;
}

/** Role label + the plain one-line "for what" the brief asks for. */
const ROLE_META: Record<string, { label: string; handles: string }> = {
  pm: { label: 'Property Manager', handles: 'Rent, service charge, lease and tenancy matters' },
  fm: { label: 'Facilities Manager', handles: 'Power, water, plumbing, generator and maintenance issues' },
  cso: { label: 'Chief Security Officer', handles: 'Access, visitors and security emergencies' },
  gatehouse: { label: 'Gatehouse', handles: 'Visitor access and gate queries' },
  maintenance: { label: 'Maintenance Lead', handles: 'Repairs, faults and estate upkeep' },
};

/** wa.me deep link from a stored phone — through the ONE shared builder. */
function waHref(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return null;
  return whatsappShareUrl(phone, '');
}

function telHref(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 7 ? `tel:${digits}` : null;
}

export const DirectoryTab: React.FC<DirectoryTabProps> = ({ effectiveFirmId, propertyId, sessionToken, email }) => {
  const directory = useQuery(
    api.portals.getResidentEstateDirectory,
    effectiveFirmId && propertyId
      ? { firmId: effectiveFirmId, propertyId, sessionToken, userEmail: email }
      : 'skip',
  );

  const entries = directory ?? [];

  return (
    <div className="space-y-4 max-w-2xl mx-auto">
      <div className="text-center sm:text-left">
        <h2 className="text-lg font-bold text-slate-800 dark:text-white tracking-tight">Estate Directory</h2>
        <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">
          Who to contact, and for what. Tap to call or message — for emergencies, call first, then message.
        </p>
      </div>

      {directory === undefined ? (
        <div className="space-y-3" aria-live="polite" aria-busy="true">
          {[0, 1, 2].map(i => (
            <Skeleton key={i} className="h-20 rounded-md" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 p-6 text-center">
          <p className="text-sm font-bold text-slate-700 dark:text-zinc-200">No directory published yet</p>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1.5 leading-relaxed">
            Your estate management hasn't published contact roles yet. For anything urgent, use the
            Maintenance tab or Messages — they reach the right desk directly.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {entries.map(entry => {
            const meta = ROLE_META[entry.role] ?? { label: entry.role, handles: '' };
            const tel = telHref(entry.phone || entry.whatsapp);
            const wa = waHref(entry.whatsapp || entry.phone);
            return (
              <li
                key={entry.id}
                className="rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800 dark:text-white leading-snug">{entry.name}</p>
                    <p className="text-2xs font-black uppercase tracking-widest text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {meta.label}
                    </p>
                    {meta.handles && (
                      <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 leading-relaxed">{meta.handles}</p>
                    )}
                    {entry.dutyHours && (
                      <p className="text-2xs text-slate-400 dark:text-zinc-500 mt-1 font-semibold">{entry.dutyHours}</p>
                    )}
                    {entry.email && (
                      <a
                        href={`mailto:${entry.email}`}
                        className="text-2xs text-slate-500 dark:text-zinc-400 mt-1 underline-offset-2 hover:underline block break-all"
                      >
                        {entry.email}
                      </a>
                    )}
                  </div>
                  <div className="flex-shrink-0 flex items-center gap-2">
                    {tel && (
                      <a
                        href={tel}
                        aria-label={`Call ${entry.name} (${meta.label})`}
                        title={`Call ${entry.name}`}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-md bg-emerald-600 text-white shadow-sm hover:bg-emerald-500 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900"
                      >
                        <Phone className="w-4 h-4" aria-hidden="true" />
                      </a>
                    )}
                    {wa && (
                      <a
                        href={wa}
                        target="_blank"
                        rel="noopener"
                        aria-label={`WhatsApp ${entry.name} (${meta.label})`}
                        title={`WhatsApp ${entry.name}`}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-emerald-300 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900"
                      >
                        <MessageCircle className="w-4 h-4" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
