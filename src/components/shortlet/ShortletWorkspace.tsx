/**
 * ShortletWorkspace — the Atrium Shortlet operator command centre (Stage 1).
 *
 * The reservation is the atomic unit: Overview answers the daily questions
 * (arrivals, departures, occupancy, outstanding money, readiness), Listings
 * manage bookable inventory, Bookings manage the reservation lifecycle,
 * Calendar shows night-level availability, Operations runs turnovers, Reports
 * are server-derived. Design tokens/primitives are the existing Atrium system.
 */

import React from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Building2 as BuildingIcon, Calendar as CalendarIcon, BedDouble as BedIcon, Users as UsersIcon, Wallet as WalletIcon, Hammer as HammerIcon, BarChart3 as ChartIcon, ListChecks as ChecksIcon, Plus as PlusIcon } from 'lucide-react';

const naira = (kobo?: number | null) => `₦${(((kobo ?? 0) as number) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

type TabId = 'overview' | 'listings' | 'bookings' | 'calendar' | 'operations' | 'reports' | 'settings';

const TABS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: BuildingIcon },
  { id: 'listings', label: 'Listings', icon: BedIcon },
  { id: 'bookings', label: 'Bookings', icon: CalendarIcon },
  { id: 'calendar', label: 'Calendar', icon: CalendarIcon },
  { id: 'operations', label: 'Operations', icon: HammerIcon },
  { id: 'reports', label: 'Reports', icon: ChartIcon },
  { id: 'settings', label: 'Settings', icon: ChecksIcon },
];

function todayISO(): string {
  return new Date(Date.now() + 3600000).toISOString().slice(0, 10); // Africa/Lagos (UTC+1)
}

const Card: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <div className={`rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#12141a] p-4 ${className}`}>{children}</div>
);

const Stat: React.FC<{ label: string; value: React.ReactNode; accent?: boolean }> = ({ label, value, accent }) => (
  <div className="rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#12141a] p-4">
    <div className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</div>
    <div className={`mt-1 text-xl font-semibold ${accent ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-900 dark:text-gray-100'}`}>{value}</div>
  </div>
);

// ── Overview ─────────────────────────────────────────────────────────────────
const OverviewTab: React.FC = () => {
  const { bearerToken } = useAuth();
  const overview = useQuery(api.shortletReports.getShortletOverview, bearerToken ? { sessionToken: bearerToken } : 'skip');
  if (!overview) return <div className="p-6 text-sm text-gray-500">Loading overview…</div>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Arrivals today" value={overview.arrivalsToday.length} />
        <Stat label="Departures today" value={overview.departuresToday.length} />
        <Stat label="Occupancy" value={`${overview.occupancyPct}%`} accent />
        <Stat label="Available units" value={overview.availableUnits} />
        <Stat label="Pending requests" value={overview.pendingRequests.length} />
        <Stat label="Outstanding" value={naira(overview.outstandingKobo)} />
        <Stat label="Deposits held" value={naira(overview.depositsHeldKobo)} />
        <Stat label="Blocked / maintenance" value={`${overview.blockedUnits} / ${overview.maintenanceUnits}`} />
      </div>
      <Card>
        <div className="text-sm font-semibold mb-2">Arrivals today</div>
        {overview.arrivalsToday.length === 0 ? (
          <div className="text-sm text-gray-500">No arrivals today.</div>
        ) : (
          <ul className="text-sm space-y-1">
            {overview.arrivalsToday.map((a: any) => (
              <li key={a.reservationId} className="flex justify-between"><span>Reservation {String(a.reservationId).slice(-6)}</span><span className="text-gray-500">{a.checkIn} · {a.status}</span></li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <div className="text-sm font-semibold mb-2">Published listings</div>
        <div className="text-sm text-gray-600 dark:text-gray-300">{overview.listings.published} of {overview.listings.total} listings are published for direct booking.</div>
      </Card>
    </div>
  );
};

// ── Listings ─────────────────────────────────────────────────────────────────
const ListingsTab: React.FC<{ onCreated: () => void }> = ({ onCreated }) => {
  const { bearerToken } = useAuth();
  const { addToast } = useUI();
  const listings = useQuery(api.shortletListings.getListings, bearerToken ? { sessionToken: bearerToken } : 'skip');
  const createListing = useMutation(api.shortletListings.createListing);
  const publish = useMutation(api.shortletListings.setListingStatus);
  const [showForm, setShowForm] = React.useState(false);
  const [form, setForm] = React.useState({ title: '', baseNightly: '', maxGuests: '2', bedrooms: '1', bathrooms: '1', deposit: '0', cleaning: '0' });

  const submit = async () => {
    try {
      await createListing({
        sessionToken: bearerToken ?? undefined,
        title: form.title,
        baseNightlyKobo: Math.round(parseFloat(form.baseNightly || '0') * 100),
        maxGuests: parseInt(form.maxGuests || '2', 10),
        bedrooms: parseInt(form.bedrooms || '1', 10),
        bathrooms: parseInt(form.bathrooms || '1', 10),
        refundableDepositKobo: Math.round(parseFloat(form.deposit || '0') * 100),
        cleaningFeeKobo: Math.round(parseFloat(form.cleaning || '0') * 100),
      });
      addToast('Listing created as a draft. Publish it when ready.', { type: 'success' });
      setShowForm(false);
      setForm({ title: '', baseNightly: '', maxGuests: '2', bedrooms: '1', bathrooms: '1', deposit: '0', cleaning: '0' });
      onCreated();
    } catch (e: any) {
      addToast(e?.message ?? 'Could not create listing', { type: 'error' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-gray-500">{listings ? `${listings.length} listing(s)` : 'Loading…'}</div>
        <button onClick={() => setShowForm((v) => !v)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white hover:bg-emerald-700">
          <PlusIcon className="h-4 w-4" /> New listing
        </button>
      </div>
      {showForm && (
        <Card>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <label className="col-span-2 md:col-span-4">Title<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Ocean-view 2-bed, Lekki" /></label>
            <label>Nightly (₦)<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.baseNightly} onChange={(e) => setForm({ ...form, baseNightly: e.target.value })} placeholder="85000" /></label>
            <label>Max guests<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.maxGuests} onChange={(e) => setForm({ ...form, maxGuests: e.target.value })} /></label>
            <label>Bedrooms<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.bedrooms} onChange={(e) => setForm({ ...form, bedrooms: e.target.value })} /></label>
            <label>Bathrooms<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.bathrooms} onChange={(e) => setForm({ ...form, bathrooms: e.target.value })} /></label>
            <label>Cleaning fee (₦)<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.cleaning} onChange={(e) => setForm({ ...form, cleaning: e.target.value })} /></label>
            <label>Deposit (₦)<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.deposit} onChange={(e) => setForm({ ...form, deposit: e.target.value })} /></label>
          </div>
          <div className="mt-3 flex gap-2">
            <button onClick={submit} disabled={!form.title} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white disabled:opacity-50">Create draft listing</button>
            <button onClick={() => setShowForm(false)} className="rounded-lg border px-4 py-2 text-sm">Cancel</button>
          </div>
        </Card>
      )}
      <div className="grid md:grid-cols-2 gap-3">
        {(listings ?? []).map((l: any) => (
          <Card key={l._id}>
            <div className="flex items-start justify-between">
              <div>
                <div className="font-medium">{l.title}</div>
                <div className="text-xs text-gray-500">/s/{l.slug} · {l.status}</div>
              </div>
              {l.status !== 'published' && (
                <button onClick={async () => { try { await publish({ sessionToken: bearerToken ?? undefined, listingId: l._id, status: 'published' }); onCreated(); } catch (e: any) { addToast(e?.message ?? 'Failed', { type: 'error' }); } }} className="rounded-lg border px-2 py-1 text-xs hover:bg-emerald-50 dark:hover:bg-white/5">Publish</button>
              )}
              {l.status === 'published' && (
                <button onClick={async () => { try { await publish({ sessionToken: bearerToken ?? undefined, listingId: l._id, status: 'blocked' }); onCreated(); } catch (e: any) { addToast(e?.message ?? 'Failed', { type: 'error' }); } }} className="rounded-lg border px-2 py-1 text-xs hover:bg-red-50 dark:hover:bg-white/5">Unpublish</button>
              )}
            </div>
            <div className="mt-2 text-sm text-gray-600 dark:text-gray-300">Base {naira(l.baseNightlyKobo)} / night · max {l.maxGuests ?? '—'} guests</div>
          </Card>
        ))}
      </div>
    </div>
  );
};

// ── Bookings ─────────────────────────────────────────────────────────────────
const BookingsTab: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const { bearerToken } = useAuth();
  const { addToast } = useUI();
  const reservations = useQuery(api.shortletReservations.getReservations, bearerToken ? { sessionToken: bearerToken } : 'skip');
  const listings = useQuery(api.shortletListings.getListings, bearerToken ? { sessionToken: bearerToken } : 'skip');
  const createHold = useMutation(api.shortletHolds.createHold);
  const reserve = useMutation(api.shortletReservations.reserveFromHold);
  const confirm = useMutation(api.shortletReservations.confirmReservation);
  const cancel = useMutation(api.shortletReservations.cancelReservation);
  const checkIn = useMutation(api.shortletReservations.checkIn);
  const checkOut = useMutation(api.shortletReservations.checkOut);
  const recordPayment = useMutation(api.shortletPayments.recordManualPayment);
  const issueToken = useMutation(api.shortletPortal.issuePortalToken);

  const [showForm, setShowForm] = React.useState(false);
  const [form, setForm] = React.useState({ listingId: '', checkIn: todayISO(), checkOut: '', guests: '2', guestName: '', guestEmail: '', markPaid: false, note: '' });

  const submit = async () => {
    try {
      const hold = await createHold({
        sessionToken: bearerToken ?? undefined,
        listingId: form.listingId as any,
        checkIn: form.checkIn,
        checkOut: form.checkOut,
        guests: parseInt(form.guests || '2', 10),
        source: 'staff',
      });
      const res = await reserve({
        sessionToken: bearerToken ?? undefined,
        holdId: hold.holdId,
        guestName: form.guestName || undefined,
        guestEmail: form.guestEmail || undefined,
      });
      if (form.markPaid) {
        await recordPayment({
          sessionToken: bearerToken ?? undefined,
          reservationId: res.reservationId,
          amountKobo: (hold as any).quote?.totalKobo ?? 0,
          purpose: 'accommodation',
          reference: `manual-${Date.now()}`,
          evidenceNote: form.note || 'Manual booking recorded as paid at creation.',
        });
      }
      addToast('Booking created.', { type: 'success' });
      setShowForm(false);
      onChanged();
    } catch (e: any) {
      addToast(e?.message ?? 'Could not create booking', { type: 'error' });
    }
  };

  const act = async (fn: () => Promise<any>) => {
    try { await fn(); onChanged(); } catch (e: any) { addToast(e?.message ?? 'Action failed', { type: 'error' }); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-gray-500">{reservations ? `${reservations.length} reservation(s)` : 'Loading…'}</div>
        <button onClick={() => setShowForm((v) => !v)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white"><PlusIcon className="h-4 w-4" /> Manual booking</button>
      </div>
      {showForm && (
        <Card>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <label className="col-span-2">Listing
              <select className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.listingId} onChange={(e) => setForm({ ...form, listingId: e.target.value })}>
                <option value="">Select…</option>
                {(listings ?? []).map((l: any) => <option key={l._id} value={String(l._id)}>{l.title}</option>)}
              </select>
            </label>
            <label>Check-in<input type="date" className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.checkIn} onChange={(e) => setForm({ ...form, checkIn: e.target.value })} /></label>
            <label>Check-out<input type="date" className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.checkOut} onChange={(e) => setForm({ ...form, checkOut: e.target.value })} /></label>
            <label>Guests<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.guests} onChange={(e) => setForm({ ...form, guests: e.target.value })} /></label>
            <label>Guest name<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.guestName} onChange={(e) => setForm({ ...form, guestName: e.target.value })} /></label>
            <label className="col-span-2">Guest email<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.guestEmail} onChange={(e) => setForm({ ...form, guestEmail: e.target.value })} /></label>
            <label className="col-span-2 md:col-span-3">Note (audit evidence for manual confirmation)<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
            <label className="flex items-end gap-2 text-xs"><input type="checkbox" checked={form.markPaid} onChange={(e) => setForm({ ...form, markPaid: e.target.checked })} /> Mark paid (operator-confirmed)</label>
          </div>
          <div className="mt-3 flex gap-2">
            <button onClick={submit} disabled={!form.listingId || !form.checkOut} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white disabled:opacity-50">Create booking</button>
            <button onClick={() => setShowForm(false)} className="rounded-lg border px-4 py-2 text-sm">Cancel</button>
          </div>
        </Card>
      )}
      <div className="space-y-2">
        {(reservations ?? []).slice(0, 100).map((r: any) => (
          <Card key={r._id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium">{r.checkIn} → {r.checkOut} · {r.nights} night(s) · <span className="uppercase text-xs">{r.status}</span> {r.confirmationMethod ? <span className="ml-1 rounded bg-gray-100 dark:bg-white/10 px-1.5 py-0.5 text-[10px]">{r.confirmationMethod}</span> : null}</div>
                <div className="text-xs text-gray-500">{naira(r.totalKobo)} · payment: {r.paymentState}</div>
              </div>
              <div className="flex flex-wrap gap-1 text-xs">
                {r.status === 'reserved' && (
                  <>
                    <button onClick={() => act(() => confirm({ sessionToken: bearerToken ?? undefined, reservationId: r._id, method: 'operator_manual', note: 'Operator confirmed by workspace action.' }))} className="rounded-lg border px-2 py-1">Confirm (manual)</button>
                    <button onClick={() => act(() => cancel({ sessionToken: bearerToken ?? undefined, reservationId: r._id, reason: 'operator cancellation' }))} className="rounded-lg border px-2 py-1">Cancel</button>
                  </>
                )}
                {r.status === 'confirmed' && <button onClick={() => act(() => checkIn({ sessionToken: bearerToken ?? undefined, reservationId: r._id }))} className="rounded-lg border px-2 py-1">Check in</button>}
                {r.status === 'checked_in' && <button onClick={() => act(() => checkOut({ sessionToken: bearerToken ?? undefined, reservationId: r._id }))} className="rounded-lg border px-2 py-1">Check out</button>}
                {(r.status === 'confirmed' || r.status === 'checked_in' || r.status === 'checked_out') && (
                  <button onClick={() => act(async () => { const t = await issueToken({ sessionToken: bearerToken ?? undefined, reservationId: r._id }); if ((t as any).token) addToast('Portal link created — deliver the token to the guest (shown once).', { type: 'success' }); else addToast('Portal token already active.', { type: 'success' }); })} className="rounded-lg border px-2 py-1">Guest link</button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
};

// ── Calendar ─────────────────────────────────────────────────────────────────
const CalendarTab: React.FC = () => {
  const { bearerToken } = useAuth();
  const today = todayISO();
  const from = today;
  const to = new Date(Date.now() + 29 * 86400000 + 3600000).toISOString().slice(0, 10);
  const calendar = useQuery(api.shortletAvailability.getFirmCalendar, bearerToken ? { sessionToken: bearerToken, from, to } : 'skip');
  const colorFor = (state: string) => state === 'available' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
    : state === 'held' ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'
    : state === 'blocked' || state === 'maintenance' ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300'
    : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300';
  return (
    <div className="space-y-3">
      <div className="text-xs text-gray-500">{from} → {to} (30 nights · Africa/Lagos). Nights are the inventory truth; a blocked night is never bookable.</div>
      {(calendar ?? []).map((row: any) => (
        <Card key={row.listingId}>
          <div className="text-sm font-medium mb-2">{row.title} <span className="text-xs text-gray-400">({row.status})</span></div>
          <div className="grid grid-cols-10 md:grid-cols-15 gap-1">
            {row.nights.map((n: any) => (
              <div key={n.nightDate} title={`${n.nightDate}: ${n.state}`} className={`rounded-md px-1 py-1 text-[10px] text-center ${colorFor(n.state)}`}>
                {n.nightDate.slice(8)}
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
};

// ── Operations ───────────────────────────────────────────────────────────────
const OperationsTab: React.FC = () => {
  const { bearerToken } = useAuth();
  const board = useQuery(api.shortletOps.getTurnoverBoard, bearerToken ? { sessionToken: bearerToken } : 'skip');
  return (
    <div className="grid md:grid-cols-3 gap-3">
      {(board ?? []).map((b: any) => (
        <Card key={b.listingId}>
          <div className="text-sm font-medium">{b.title}</div>
          <div className="mt-1 text-xs uppercase tracking-wide text-gray-500">{b.state}</div>
          <div className="mt-2 text-xs text-gray-500">{b.openTasks} open turnover task(s)</div>
        </Card>
      ))}
    </div>
  );
};

// ── Reports ──────────────────────────────────────────────────────────────────
const ReportsTab: React.FC = () => {
  const { bearerToken } = useAuth();
  const from = todayISO().slice(0, 8) + '01';
  const to = todayISO();
  const report = useQuery(api.shortletReports.getPeriodReport, bearerToken ? { sessionToken: bearerToken, from, to } : 'skip');
  if (!report) return <div className="p-6 text-sm text-gray-500">Loading report…</div>;
  return (
    <div className="space-y-4">
      <div className="text-xs text-gray-500">Period {from} → {to}. Server-derived from reservations and payments; deposits are liabilities, never revenue.</div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Occupancy" value={`${report.occupancyPct}%`} />
        <Stat label="Booked nights" value={report.bookedNights} />
        <Stat label="ADR" value={naira(report.adrKobo)} />
        <Stat label="RevPAU" value={naira(report.revpauKobo)} />
        <Stat label="Accommodation revenue" value={naira(report.accommodationRevenueKobo)} accent />
        <Stat label="Extras revenue" value={naira(report.extrasRevenueKobo)} />
        <Stat label="Refunds" value={naira(report.refundsKobo)} />
        <Stat label="Cancellations" value={`${report.cancellations} (${report.cancellationRatePct}%)`} />
        <Stat label="Avg length of stay" value={`${report.averageLengthOfStayNights}`} />
        <Stat label="Outstanding" value={naira(report.outstandingKobo)} />
        <Stat label="Deposits held" value={naira(report.depositsHeldKobo)} />
        <Stat label="Reservations" value={report.reservations} />
      </div>
    </div>
  );
};

// ── Settings (embed config) ──────────────────────────────────────────────────
const SettingsTab: React.FC = () => {
  const { bearerToken } = useAuth();
  const { addToast } = useUI();
  const listings = useQuery(api.shortletListings.getListings, bearerToken ? { sessionToken: bearerToken } : 'skip');
  const createEmbed = useMutation(api.shortletPublicBooking.createEmbedConfig);
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [snippet, setSnippet] = React.useState<string | null>(null);
  const [pageSlug, setPageSlug] = React.useState('');
  const [hostedUrl, setHostedUrl] = React.useState<string | null>(null);
  const createHosted = async () => {
    try {
      const ids = Object.entries(selected).filter(([, v]) => v).map(([k]) => k as any);
      if (ids.length === 0) { addToast('Select at least one listing.', { type: 'error' }); return; }
      const r = await createEmbed({ sessionToken: bearerToken ?? undefined, kind: 'hosted', slug: pageSlug, listingIds: ids, allowedOrigins: [window.location.origin] });
      setHostedUrl(`${window.location.origin}/s/${pageSlug}`);
      addToast('Hosted booking page created.', { type: 'success' });
      void r;
    } catch (e: any) { addToast(e?.message ?? 'Failed', { type: 'error' }); }
  };
  const createWidget = async () => {
    try {
      const ids = Object.entries(selected).filter(([, v]) => v).map(([k]) => k as any);
      if (ids.length === 0) { addToast('Select at least one listing.', { type: 'error' }); return; }
      const r = await createEmbed({ sessionToken: bearerToken ?? undefined, kind: 'widget', listingIds: ids, allowedOrigins: [window.location.origin] });
      setSnippet(`<iframe src="${window.location.origin}/embed/shortlet/${(r as any).token}" style="width:100%;height:640px;border:0" title="Book with us"></iframe>`);
      addToast('Widget snippet created — paste it into your website.', { type: 'success' });
    } catch (e: any) { addToast(e?.message ?? 'Failed', { type: 'error' }); }
  };
  return (
    <div className="space-y-4">
      <Card>
        <div className="text-sm font-semibold mb-2">Website & booking settings</div>
        <div className="text-xs text-gray-500 mb-3">Select the listings to publish, then create a hosted booking page and/or an embeddable widget. Origins are allowlisted server-side.</div>
        <div className="space-y-1 mb-3">
          {(listings ?? []).map((l: any) => (
            <label key={l._id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!selected[String(l._id)]} onChange={(e) => setSelected({ ...selected, [String(l._id)]: e.target.checked })} />
              {l.title} <span className="text-xs text-gray-400">({l.status})</span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">Hosted page slug<input className="mt-1 block w-56 rounded-lg border px-3 py-2 bg-transparent" placeholder="oceanview-lagos" value={pageSlug} onChange={(e) => setPageSlug(e.target.value)} /></label>
          <button onClick={createHosted} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm text-white">Create hosted page</button>
          <button onClick={createWidget} className="rounded-lg border px-3 py-2 text-sm">Create widget snippet</button>
        </div>
        {hostedUrl && <div className="mt-3 text-sm">Booking page: <span className="font-mono text-xs">{hostedUrl}</span></div>}
        {snippet && <textarea readOnly value={snippet} className="mt-3 w-full h-24 rounded-lg border bg-transparent p-2 font-mono text-xs" />}
        <div className="mt-4 text-xs text-gray-500">Online guest payment is DISABLED until the Paystack arrangement (gate G3) is approved. Guests can request a booking; operators confirm manually.</div>
      </Card>
    </div>
  );
};

// ── Shell ────────────────────────────────────────────────────────────────────
export const ShortletWorkspace: React.FC = () => {
  const [tab, setTab] = React.useState<TabId>('overview');
  const { currentUser } = useAuth();
  const [reloadKey, setReloadKey] = React.useState(0);
  const reload = () => setReloadKey((k) => k + 1);
  return (
    <div className="h-full flex flex-col bg-gray-50 dark:bg-[#0e0f13] text-gray-900 dark:text-gray-100">
      <div className="px-4 md:px-6 pt-4 pb-2 border-b border-gray-200 dark:border-white/10">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold">Shortlet Operations</h1>
            <p className="text-xs text-gray-500">{currentUser?.email ?? ''} · workspace data is firm-scoped</p>
          </div>
        </div>
        <nav className="mt-3 flex gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap ${tab === t.id ? 'bg-emerald-600 text-white' : 'hover:bg-gray-100 dark:hover:bg-white/5'}`}>
              <t.icon className="h-4 w-4" /> {t.label}
            </button>
          ))}
        </nav>
      </div>
      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4">
        {tab === 'overview' && <OverviewTab />}
        {tab === 'listings' && <ListingsTab onCreated={reload} />}
        {tab === 'bookings' && <BookingsTab key={reloadKey} onChanged={reload} />}
        {tab === 'calendar' && <CalendarTab key={`cal-${reloadKey}`} />}
        {tab === 'operations' && <OperationsTab />}
        {tab === 'reports' && <ReportsTab />}
        {tab === 'settings' && <SettingsTab />}
      </div>
    </div>
  );
};

export default ShortletWorkspace;
