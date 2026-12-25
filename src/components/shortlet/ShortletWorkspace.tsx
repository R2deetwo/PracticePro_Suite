/**
 * ShortletWorkspace — the Atrium Shortlet operator command centre.
 *
 * The reservation is the atomic unit: Overview answers the daily questions
 * (arrivals, departures, occupancy, outstanding money, readiness), Listings
 * manage bookable inventory, Bookings manage the reservation lifecycle,
 * Calendar shows night-level availability, Operations runs turnovers and the
 * maintenance queue, Reports are server-derived. Design tokens/primitives are
 * the existing Atrium system.
 *
 * SLICE 2 (staff operations console): the Overview today-board and the
 * Operations queues (turnover tasks, maintenance tickets, unblock nights) and
 * the booking detail panel are gated by the FIRM FLAG `shortletStaffConsole`
 * (fail-closed; admins toggle it in Operations). Everything stays non-payment:
 * settlement truth is read-only and manual-path only (gate G3 unchanged).
 */

import React from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUI } from '../../contexts/UIContext';
import { Building2 as BuildingIcon, Calendar as CalendarIcon, BedDouble as BedIcon, Hammer as HammerIcon, BarChart3 as ChartIcon, ListChecks as ChecksIcon, Plus as PlusIcon } from 'lucide-react';
import { Button, Input, Select, Textarea, ToggleSwitch, MoneyInput } from '../ui';
import { parseMoneyValue } from '../../utils/moneyInput';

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
  <div className={`rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#12141a] p-4 ${className}`}>{children}</div>
);

const Stat: React.FC<{ label: string; value: React.ReactNode; accent?: boolean }> = ({ label, value, accent }) => (
  <div className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#12141a] p-4">
    <div className="text-2xs uppercase tracking-wide text-slate-500 dark:text-zinc-400">{label}</div>
    <div className={`mt-1 text-xl font-semibold ${accent ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-zinc-100'}`}>{value}</div>
  </div>
);

// ── Staff console (slice 2 — firm flag `shortletStaffConsole`, fail-closed) ──
const ConsoleToday: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const { bearerToken } = useAuth();
  const { addToast } = useUI();
  const board = useQuery(api.shortletConsole.getTodayBoard, bearerToken ? { sessionToken: bearerToken } : 'skip');
  const checkIn = useMutation(api.shortletReservations.checkIn);
  const checkOut = useMutation(api.shortletReservations.checkOut);
  const act = async (fn: () => Promise<any>, ok: string) => {
    try { await fn(); addToast(ok, { type: 'success' }); onChanged(); } catch (e: any) { addToast(e?.message ?? 'Action failed', { type: 'error' }); }
  };
  if (!board) return <Card><div className="text-sm text-slate-500">Loading today board…</div></Card>;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Card>
          <div className="text-sm font-semibold mb-2">Arrivals today ({board.arrivals.length})</div>
          {board.arrivals.length === 0 ? (
            <div className="text-sm text-slate-500">No arrivals today.</div>
          ) : (
            <ul className="space-y-2">
              {board.arrivals.map((a: any) => (
                <li key={String(a.reservationId)} className="flex items-center justify-between gap-2 text-sm">
                  <div><span className="font-medium">{a.guestName ?? 'Guest'}</span><span className="text-slate-500"> · {a.listingTitle}</span></div>
                  {a.status === 'confirmed' ? (
                    <Button size="sm" variant="outline" onClick={() => act(() => checkIn({ sessionToken: bearerToken ?? undefined, reservationId: a.reservationId }), 'Guest checked in.')}>Check in</Button>
                  ) : (
                    <span className="text-xs uppercase text-slate-400">{a.status} · {a.paymentState}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <div className="text-sm font-semibold mb-2">Departures today ({board.departures.length})</div>
          {board.departures.length === 0 ? (
            <div className="text-sm text-slate-500">No departures today.</div>
          ) : (
            <ul className="space-y-2">
              {board.departures.map((d: any) => (
                <li key={String(d.reservationId)} className="flex items-center justify-between gap-2 text-sm">
                  <div><span className="font-medium">{d.guestName ?? 'Guest'}</span><span className="text-slate-500"> · {d.listingTitle}</span></div>
                  {d.status === 'checked_in' ? (
                    <Button size="sm" variant="outline" onClick={() => act(() => checkOut({ sessionToken: bearerToken ?? undefined, reservationId: d.reservationId }), 'Checked out — turnover task created.')}>Check out</Button>
                  ) : (
                    <span className="text-xs uppercase text-slate-400">{d.status}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="text-xs text-slate-500">In-house now: {board.inHouse.length} · open turnover tasks: {board.queues.openTurnoverTasks} · open maintenance tickets: {board.queues.openMaintenanceTickets}</div>
    </div>
  );
};

const ConsoleGate: React.FC<{ role: string; onToggled: () => void }> = ({ role, onToggled }) => {
  const { bearerToken } = useAuth();
  const { addToast } = useUI();
  const toggle = useMutation(api.shortletConsole.setConsoleFlag);
  const canToggle = role === 'Founder' || role === 'Admin' || role === 'property_manager';
  return (
    <Card className="!border-amber-300 dark:!border-amber-500/40">
      <div className="text-sm font-medium">Staff operations console is disabled for this workspace.</div>
      <div className="mt-1 text-xs text-slate-500">The console adds the today board, the housekeeping and maintenance queues and booking details. It is a per-workspace feature flag, off by default. Payments are not part of the console.</div>
      {canToggle && (
        <div className="mt-2">
          <Button size="sm" variant="success" onClick={async () => { try { await toggle({ sessionToken: bearerToken ?? undefined, enabled: true }); addToast('Console enabled for this workspace.', { type: 'success' }); onToggled(); } catch (e: any) { addToast(e?.message ?? 'Failed', { type: 'error' }); } }}>Enable console</Button>
        </div>
      )}
    </Card>
  );
};

// ── Overview ─────────────────────────────────────────────────────────────────
const OverviewTab: React.FC<{ consoleEnabled: boolean; consoleRole: string; onChanged: () => void }> = ({ consoleEnabled, consoleRole, onChanged }) => {
  const { bearerToken } = useAuth();
  const overview = useQuery(api.shortletReports.getShortletOverview, bearerToken ? { sessionToken: bearerToken } : 'skip');
  if (!overview) return <div className="p-6 text-sm text-slate-500">Loading overview…</div>;
  return (
    <div className="space-y-4">
      {consoleEnabled
        ? <ConsoleToday onChanged={onChanged} />
        : <ConsoleGate role={consoleRole} onToggled={onChanged} />}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Occupancy" value={`${overview.occupancyPct}%`} accent />
        <Stat label="Available units" value={overview.availableUnits} />
        <Stat label="Pending requests" value={overview.pendingRequests.length} />
        <Stat label="Outstanding" value={naira(overview.outstandingKobo)} />
        <Stat label="Deposits held" value={naira(overview.depositsHeldKobo)} />
        <Stat label="Blocked / maintenance" value={`${overview.blockedUnits} / ${overview.maintenanceUnits}`} />
      </div>
      <Card>
        <div className="text-sm font-semibold mb-2">Published listings</div>
        <div className="text-sm text-slate-600 dark:text-zinc-300">{overview.listings.published} of {overview.listings.total} listings are published for direct booking.</div>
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
        baseNightlyKobo: Math.round((parseMoneyValue(form.baseNightly) ?? 0) * 100),
        maxGuests: parseInt(form.maxGuests || '2', 10),
        bedrooms: parseInt(form.bedrooms || '1', 10),
        bathrooms: parseInt(form.bathrooms || '1', 10),
        refundableDepositKobo: Math.round((parseMoneyValue(form.deposit) ?? 0) * 100),
        cleaningFeeKobo: Math.round((parseMoneyValue(form.cleaning) ?? 0) * 100),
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
        <div className="text-sm text-slate-500">{listings ? `${listings.length} listing(s)` : 'Loading…'}</div>
        <Button variant="success" icon={PlusIcon} onClick={() => setShowForm((v) => !v)}>New listing</Button>
      </div>
      {showForm && (
        <Card>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div className="col-span-2 md:col-span-4"><Input label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Ocean-view 2-bed, Lekki" /></div>
            <MoneyInput label="Nightly (₦)" value={form.baseNightly} onChange={(v, text) => setForm({ ...form, baseNightly: text })} currency="" placeholder="85000" />
            <Input label="Max guests" value={form.maxGuests} onChange={(e) => setForm({ ...form, maxGuests: e.target.value })} />
            <Input label="Bedrooms" value={form.bedrooms} onChange={(e) => setForm({ ...form, bedrooms: e.target.value })} />
            <Input label="Bathrooms" value={form.bathrooms} onChange={(e) => setForm({ ...form, bathrooms: e.target.value })} />
            <MoneyInput label="Cleaning fee (₦)" value={form.cleaning} onChange={(v, text) => setForm({ ...form, cleaning: text })} currency="" />
            <MoneyInput label="Deposit (₦)" value={form.deposit} onChange={(v, text) => setForm({ ...form, deposit: text })} currency="" />
          </div>
          <div className="mt-3 flex gap-2">
            <Button variant="success" onClick={submit} disabled={!form.title}>Create draft listing</Button>
            <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
          </div>
        </Card>
      )}
      <div className="grid md:grid-cols-2 gap-3">
        {(listings ?? []).map((l: any) => (
          <Card key={l._id}>
            <div className="flex items-start justify-between">
              <div>
                <div className="font-medium">{l.title}</div>
                <div className="text-xs text-slate-500">/s/{l.slug} · {l.status}</div>
              </div>
              {l.status !== 'published' && (
                <Button variant="outline" size="sm" onClick={async () => { try { await publish({ sessionToken: bearerToken ?? undefined, listingId: l._id, status: 'published' }); onCreated(); } catch (e: any) { addToast(e?.message ?? 'Failed', { type: 'error' }); } }}>Publish</Button>
              )}
              {l.status === 'published' && (
                <Button variant="outline" size="sm" onClick={async () => { try { await publish({ sessionToken: bearerToken ?? undefined, listingId: l._id, status: 'blocked' }); onCreated(); } catch (e: any) { addToast(e?.message ?? 'Failed', { type: 'error' }); } }}>Unpublish</Button>
              )}
            </div>
            <div className="mt-2 text-sm text-slate-600 dark:text-zinc-300">Base {naira(l.baseNightlyKobo)} / night · max {l.maxGuests ?? '—'} guests</div>
          </Card>
        ))}
      </div>
    </div>
  );
};

// ── Bookings ─────────────────────────────────────────────────────────────────
const ReservationDetailPanel: React.FC<{ reservationId: string; onClose: () => void }> = ({ reservationId, onClose }) => {
  const { bearerToken } = useAuth();
  const detail = useQuery(api.shortletConsole.getReservationDetail, bearerToken ? { sessionToken: bearerToken, reservationId: reservationId as any } : 'skip');
  if (!detail) return <Card><div className="text-sm text-slate-500">Loading reservation…</div></Card>;
  const r = detail.reservation as any;
  return (
    <Card>
      <div className="flex items-center justify-between">
        <div className="text-sm font-semibold">Reservation detail</div>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>
      <div className="mt-1 text-xs uppercase tracking-wide text-slate-500">{String(r.status)} · {String(r.confirmationMethod ?? 'unconfirmed')} · {detail.listing?.title ?? ''}</div>
      <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Guest" value={detail.guest?.name ?? '—'} />
        <Stat label="Stay" value={`${r.checkIn} → ${r.checkOut}`} />
        <Stat label="Total" value={naira(detail.settlement.totalKobo)} />
        <Stat label="Outstanding" value={naira(detail.settlement.outstandingKobo)} />
      </div>
      <div className="mt-3 grid md:grid-cols-2 gap-3">
        <div>
          <div className="text-xs uppercase tracking-wide text-slate-500 mb-1">Nights</div>
          <div className="flex flex-wrap gap-1">
            {detail.nights.map((n: any) => (
              <span key={n.nightDate} className="rounded bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 text-2xs">{n.nightDate.slice(5)} · {n.state}</span>
            ))}
            {detail.nights.length === 0 && <span className="text-xs text-slate-500">Released — no occupying nights.</span>}
          </div>
        </div>
        <div>
          <div className="text-xs uppercase tracking-wide text-slate-500 mb-1">Audit timeline</div>
          <ul className="text-xs space-y-0.5">
            {detail.timeline.slice(-6).map((e: any, i: number) => (
              <li key={i} className="text-slate-600 dark:text-zinc-300">{String(e.at).slice(0, 16).replace('T', ' ')}Z · {e.eventType}</li>
            ))}
            {detail.timeline.length === 0 && <li className="text-slate-500">No events recorded.</li>}
          </ul>
        </div>
      </div>
      <div className="mt-3 text-xs text-slate-500">Money is read-only here: settlement truth is server-derived; recording a payment stays on the manual, operator-labelled path (online guest payment remains disabled — gate G3).</div>
    </Card>
  );
};

const BookingsTab: React.FC<{ onChanged: () => void; consoleEnabled: boolean }> = ({ onChanged, consoleEnabled }) => {
  const { bearerToken } = useAuth();
  const { addToast } = useUI();
  const [detailId, setDetailId] = React.useState<string | null>(null);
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
        <div className="text-sm text-slate-500">{reservations ? `${reservations.length} reservation(s)` : 'Loading…'}</div>
        <Button variant="success" icon={PlusIcon} onClick={() => setShowForm((v) => !v)}>Manual booking</Button>
      </div>
      {showForm && (
        <Card>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div className="col-span-2">
              <Select label="Listing" value={form.listingId} onChange={(e) => setForm({ ...form, listingId: e.target.value })} placeholder="Select…" options={(listings ?? []).map((l: any) => ({ value: String(l._id), label: l.title }))} />
            </div>
            <Input label="Check-in" type="date" value={form.checkIn} onChange={(e) => setForm({ ...form, checkIn: e.target.value })} />
            <Input label="Check-out" type="date" value={form.checkOut} onChange={(e) => setForm({ ...form, checkOut: e.target.value })} />
            <Input label="Guests" value={form.guests} onChange={(e) => setForm({ ...form, guests: e.target.value })} />
            <Input label="Guest name" value={form.guestName} onChange={(e) => setForm({ ...form, guestName: e.target.value })} />
            <div className="col-span-2"><Input label="Guest email" type="email" value={form.guestEmail} onChange={(e) => setForm({ ...form, guestEmail: e.target.value })} /></div>
            <div className="col-span-2 md:col-span-3"><Input label="Note (audit evidence for manual confirmation)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
            <div className="flex items-end gap-2 text-xs pb-2">
              <ToggleSwitch checked={form.markPaid} onChange={(v) => setForm({ ...form, markPaid: v })} label="Mark paid (operator-confirmed)" />
              Mark paid (operator-confirmed)
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <Button variant="success" onClick={submit} disabled={!form.listingId || !form.checkOut}>Create booking</Button>
            <Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button>
          </div>
        </Card>
      )}
      <div className="space-y-2">
        {(reservations ?? []).slice(0, 100).map((r: any) => (
          <Card key={r._id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium">{r.checkIn} → {r.checkOut} · {r.nights} night(s) · <span className="uppercase text-xs">{r.status}</span> {r.confirmationMethod ? <span className="ml-1 rounded bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 text-2xs">{r.confirmationMethod}</span> : null}</div>
                <div className="text-xs text-slate-500">{naira(r.totalKobo)} · payment: {r.paymentState}</div>
              </div>
              <div className="flex flex-wrap gap-1 text-xs">
                {consoleEnabled && (
                  <Button variant="outline" size="sm" onClick={() => setDetailId(detailId === String(r._id) ? null : String(r._id))}>{detailId === String(r._id) ? 'Hide detail' : 'Detail'}</Button>
                )}
                {r.status === 'reserved' && (
                  <>
                    <Button variant="outline" size="sm" onClick={() => act(() => confirm({ sessionToken: bearerToken ?? undefined, reservationId: r._id, method: 'operator_manual', note: 'Operator confirmed by workspace action.' }))}>Confirm (manual)</Button>
                    <Button variant="outline" size="sm" onClick={() => act(() => cancel({ sessionToken: bearerToken ?? undefined, reservationId: r._id, reason: 'operator cancellation' }))}>Cancel</Button>
                  </>
                )}
                {r.status === 'confirmed' && <Button variant="outline" size="sm" onClick={() => act(() => checkIn({ sessionToken: bearerToken ?? undefined, reservationId: r._id }))}>Check in</Button>}
                {r.status === 'checked_in' && <Button variant="outline" size="sm" onClick={() => act(() => checkOut({ sessionToken: bearerToken ?? undefined, reservationId: r._id }))}>Check out</Button>}
                {(r.status === 'confirmed' || r.status === 'checked_in' || r.status === 'checked_out') && (
                  <Button variant="outline" size="sm" onClick={() => act(async () => { const t = await issueToken({ sessionToken: bearerToken ?? undefined, reservationId: r._id }); if ((t as any).token) addToast('Portal link created — deliver the token to the guest (shown once).', { type: 'success' }); else addToast('Portal token already active.', { type: 'success' }); })}>Guest link</Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
      {consoleEnabled && detailId && (
        <ReservationDetailPanel reservationId={detailId} onClose={() => setDetailId(null)} />
      )}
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
      <div className="text-xs text-slate-500">{from} → {to} (30 nights · Africa/Lagos). Nights are the inventory truth; a blocked night is never bookable.</div>
      {(calendar ?? []).map((row: any) => (
        <Card key={row.listingId}>
          <div className="text-sm font-medium mb-2">{row.title} <span className="text-xs text-slate-400">({row.status})</span></div>
          <div className="grid grid-cols-10 md:grid-cols-15 gap-1">
            {row.nights.map((n: any) => (
              <div key={n.nightDate} title={`${n.nightDate}: ${n.state}`} className={`rounded-md px-1 py-1 text-2xs text-center ${colorFor(n.state)}`}>
                {n.nightDate.slice(8)}
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
};

// ── Operations (console queues — flag-gated, non-payment) ────────────────────
const OperationsTab: React.FC<{ consoleEnabled: boolean }> = ({ consoleEnabled }) => {
  const { bearerToken } = useAuth();
  const { addToast } = useUI();
  const board = useQuery(api.shortletOps.getTurnoverBoard, bearerToken ? { sessionToken: bearerToken } : 'skip');
  const turnover = useQuery(
    api.shortletConsole.listTurnoverTasks,
    bearerToken && consoleEnabled ? { sessionToken: bearerToken, status: 'pending' } : 'skip'
  );
  const tickets = useQuery(
    api.shortletConsole.listMaintenanceTickets,
    bearerToken && consoleEnabled ? { sessionToken: bearerToken, status: 'open' } : 'skip'
  );
  const listings = useQuery(api.shortletListings.getListings, bearerToken ? { sessionToken: bearerToken } : 'skip');
  const completeTask = useMutation(api.shortletOps.completeTurnover);
  const resolveTicket = useMutation(api.shortletConsole.resolveMaintenanceTicket);
  const unblock = useMutation(api.shortletConsole.unblockNights);
  const [resolutions, setResolutions] = React.useState<Record<string, string>>({});
  const [unblockForm, setUnblockForm] = React.useState({ listingId: '', checkIn: '', checkOut: '', reason: '' });

  const unblockSubmit = async () => {
    try {
      const r = await unblock({
        sessionToken: bearerToken ?? undefined,
        listingId: unblockForm.listingId as any,
        checkIn: unblockForm.checkIn,
        checkOut: unblockForm.checkOut,
        reason: unblockForm.reason || 'Maintenance completed (operator).',
      });
      addToast(`${(r as any).cleared} night(s) released back to available.`, { type: 'success' });
      setUnblockForm({ listingId: '', checkIn: '', checkOut: '', reason: '' });
    } catch (e: any) { addToast(e?.message ?? 'Could not unblock nights', { type: 'error' }); }
  };

  if (!consoleEnabled) {
    return (
      <div className="space-y-4">
        <Card className="!border-amber-300 dark:!border-amber-500/40">
          <div className="text-sm font-medium">Operations queues live in the staff operations console, which is disabled for this workspace.</div>
          <div className="mt-1 text-xs text-slate-500">Enable the console from the Overview tab. The unit board below stays available to everyone.</div>
        </Card>
        <div className="grid md:grid-cols-3 gap-3">
          {(board ?? []).map((b: any) => (
            <Card key={b.listingId}>
              <div className="text-sm font-medium">{b.title}</div>
              <div className="mt-1 text-xs uppercase tracking-wide text-slate-500">{b.state}</div>
              <div className="mt-2 text-xs text-slate-500">{b.openTasks} open turnover task(s)</div>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-3 gap-3">
        {(board ?? []).map((b: any) => (
          <Card key={b.listingId}>
            <div className="text-sm font-medium">{b.title}</div>
            <div className="mt-1 text-xs uppercase tracking-wide text-slate-500">{b.state}</div>
            <div className="mt-2 text-xs text-slate-500">{b.openTasks} open turnover task(s)</div>
          </Card>
        ))}
      </div>
      <Card>
        <div className="text-sm font-semibold mb-2">Housekeeping queue (turnover tasks)</div>
        {(turnover ?? []).length === 0 ? (
          <div className="text-sm text-slate-500">No open turnover tasks.</div>
        ) : (
          <ul className="space-y-2">
            {(turnover ?? []).map((t: any) => (
              <li key={String(t.taskId)} className="flex flex-wrap items-center justify-between gap-2 text-sm border-b border-slate-100 dark:border-white/5 pb-2">
                <div>
                  <div className="font-medium">{t.title}</div>
                  <div className="text-xs text-slate-500">{t.listingTitle} · stay {t.checkIn} → {t.checkOut} · priority {t.priority}</div>
                </div>
                <Button size="sm" variant="success" onClick={async () => { try { await completeTask({ sessionToken: bearerToken ?? undefined, taskId: t.taskId }); addToast('Turnover completed — unit ready.', { type: 'success' }); } catch (e: any) { addToast(e?.message ?? 'Failed', { type: 'error' }); } }}>Complete</Button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 text-xs text-slate-500">Completing a turnover marks the task done. Log damage during inspection: completion records the notes on the task and routes damage to a maintenance ticket.</div>
      </Card>
      <Card>
        <div className="text-sm font-semibold mb-2">Maintenance queue (tickets)</div>
        {(tickets ?? []).length === 0 ? (
          <div className="text-sm text-slate-500">No open maintenance tickets.</div>
        ) : (
          <ul className="space-y-2">
            {(tickets ?? []).map((t: any) => (
              <li key={String(t.ticketId)} className="border-b border-slate-100 dark:border-white/5 pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div>
                    <div className="font-medium">{t.subject}</div>
                    <div className="text-xs text-slate-500">{t.category} · priority {t.priority ?? 'normal'}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Input value={resolutions[String(t.ticketId)] ?? ''} onChange={(e) => setResolutions({ ...resolutions, [String(t.ticketId)]: e.target.value })} placeholder="What was done?" containerClassName="w-56" />
                    <Button size="sm" variant="success" disabled={(resolutions[String(t.ticketId)] ?? '').trim().length < 3} onClick={async () => { try { await resolveTicket({ sessionToken: bearerToken ?? undefined, ticketId: t.ticketId, resolution: resolutions[String(t.ticketId)] }); addToast('Ticket resolved.', { type: 'success' }); } catch (e: any) { addToast(e?.message ?? 'Failed', { type: 'error' }); } }}>Resolve</Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <div className="text-sm font-semibold mb-2">Release blocked nights</div>
        <div className="text-xs text-slate-500 mb-2">After maintenance or owner use finishes, release the affected nights back to the bookable calendar. Live holds and reservations are never touched.</div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
          <div className="col-span-2">
            <Select label="Listing" value={unblockForm.listingId} onChange={(e) => setUnblockForm({ ...unblockForm, listingId: e.target.value })} placeholder="Select…" options={(listings ?? []).map((l: any) => ({ value: String(l._id), label: l.title }))} />
          </div>
          <Input label="From" type="date" value={unblockForm.checkIn} onChange={(e) => setUnblockForm({ ...unblockForm, checkIn: e.target.value })} />
          <Input label="To" type="date" value={unblockForm.checkOut} onChange={(e) => setUnblockForm({ ...unblockForm, checkOut: e.target.value })} />
          <Input label="Reason (audit)" value={unblockForm.reason} onChange={(e) => setUnblockForm({ ...unblockForm, reason: e.target.value })} placeholder="work complete" />
        </div>
        <div className="mt-3">
          <Button variant="success" onClick={unblockSubmit} disabled={!unblockForm.listingId || !unblockForm.checkIn || !unblockForm.checkOut}>Release nights</Button>
        </div>
      </Card>
    </div>
  );
};

// ── Reports ──────────────────────────────────────────────────────────────────
const ReportsTab: React.FC = () => {
  const { bearerToken } = useAuth();
  const from = todayISO().slice(0, 8) + '01';
  const to = todayISO();
  const report = useQuery(api.shortletReports.getPeriodReport, bearerToken ? { sessionToken: bearerToken, from, to } : 'skip');
  if (!report) return <div className="p-6 text-sm text-slate-500">Loading report…</div>;
  return (
    <div className="space-y-4">
      <div className="text-xs text-slate-500">Period {from} → {to}. Server-derived from reservations and payments; deposits are liabilities, never revenue.</div>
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
        <div className="text-xs text-slate-500 mb-3">Select the listings to publish, then create a hosted booking page and/or an embeddable widget. Origins are allowlisted server-side.</div>
        <div className="space-y-1 mb-3">
          {(listings ?? []).map((l: any) => (
            <label key={l._id} className="flex items-center gap-2 text-sm">
              <ToggleSwitch checked={!!selected[String(l._id)]} onChange={(v) => setSelected({ ...selected, [String(l._id)]: v })} label={`Publish ${l.title}`} />
              {l.title} <span className="text-xs text-slate-400">({l.status})</span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Input label="Hosted page slug" value={pageSlug} onChange={(e) => setPageSlug(e.target.value)} placeholder="oceanview-lagos" containerClassName="w-56" />
          <Button variant="success" onClick={createHosted}>Create hosted page</Button>
          <Button variant="secondary" onClick={createWidget}>Create widget snippet</Button>
        </div>
        {hostedUrl && <div className="mt-3 text-sm">Booking page: <span className="font-mono text-xs">{hostedUrl}</span></div>}
        {snippet && <Textarea readOnly label="Widget snippet" value={snippet} className="h-24 font-mono text-xs" />}
        <div className="mt-4 text-xs text-slate-500">Online guest payment is DISABLED until the Paystack arrangement (gate G3) is approved. Guests can request a booking; operators confirm manually.</div>
      </Card>
    </div>
  );
};

// ── Shell ────────────────────────────────────────────────────────────────────
export const ShortletWorkspace: React.FC = () => {
  const [tab, setTab] = React.useState<TabId>('overview');
  const { currentUser, bearerToken } = useAuth();
  const [reloadKey, setReloadKey] = React.useState(0);
  const reload = () => setReloadKey((k) => k + 1);
  // SLICE 2: console flag state governs the today-board, queues and details.
  const access = useQuery(api.shortletConsole.getConsoleAccess, bearerToken ? { sessionToken: bearerToken } : 'skip');
  const consoleEnabled = access?.enabled === true;
  return (
    <div className="h-full flex flex-col bg-slate-50 dark:bg-[#0e0f13] text-slate-900 dark:text-zinc-100">
      <div className="px-4 md:px-6 pt-4 pb-2 border-b border-slate-200 dark:border-white/10">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold">Shortlet Operations</h1>
            <p className="text-xs text-slate-500">{currentUser?.email ?? ''} · workspace data is firm-scoped{consoleEnabled ? ' · console on' : ''}</p>
          </div>
        </div>
        <nav className="mt-3 flex gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <Button key={t.id} variant={tab === t.id ? 'primary' : 'ghost'} onClick={() => setTab(t.id)} className="!rounded-lg !px-3 !py-1.5 text-sm whitespace-nowrap">
              <t.icon className="h-4 w-4" /> {t.label}
            </Button>
          ))}
        </nav>
      </div>
      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4">
        {tab === 'overview' && <OverviewTab consoleEnabled={consoleEnabled} consoleRole={access?.role ?? ''} onChanged={reload} />}
        {tab === 'listings' && <ListingsTab onCreated={reload} />}
        {tab === 'bookings' && <BookingsTab key={reloadKey} onChanged={reload} consoleEnabled={consoleEnabled} />}
        {tab === 'calendar' && <CalendarTab key={`cal-${reloadKey}`} />}
        {tab === 'operations' && <OperationsTab consoleEnabled={consoleEnabled} />}
        {tab === 'reports' && <ReportsTab />}
        {tab === 'settings' && <SettingsTab />}
      </div>
    </div>
  );
};

export default ShortletWorkspace;
