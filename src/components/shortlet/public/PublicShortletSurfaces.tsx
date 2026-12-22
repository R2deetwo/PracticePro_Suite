/**
 * Public Shortlet booking surfaces (Stage 2): the hosted booking page
 * (`/s/:slug`), the iframe widget (`/embed/shortlet/:token`) and the guest
 * portal (`/portal/guest/:token`).
 *
 * TRUST RULE: every price and every availability answer comes from the server
 * (publicQuote / getPublicAvailability / publicHold / publicReserve). The
 * browser never computes an amount, never confirms availability and never
 * marks a booking paid. A stale hold is rejected server-side and surfaced
 * honestly to the guest.
 */

import React from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../../../convex/_generated/api';

const naira = (kobo?: number | null) => `₦${(((kobo ?? 0) as number) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

function addDaysISO(d: string, days: number): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

export interface BookingFlowProps {
  /** Embed token (widget) — omit for hosted slug pages. */
  embedToken?: string;
  slug?: string;
  compact?: boolean;
}

export const BookingFlow: React.FC<BookingFlowProps> = ({ embedToken, slug, compact }) => {
  const [listingId, setListingId] = React.useState<string>('');
  const [checkIn, setCheckIn] = React.useState(() => addDaysISO(new Date().toISOString().slice(0, 10), 1));
  const [checkOut, setCheckOut] = React.useState(() => addDaysISO(new Date().toISOString().slice(0, 10), 3));
  const [guests, setGuests] = React.useState(2);
  const [guestName, setGuestName] = React.useState('');
  const [guestEmail, setGuestEmail] = React.useState('');
  const [guestPhone, setGuestPhone] = React.useState('');
  const [hold, setHold] = React.useState<any>(null);
  const [confirmed, setConfirmed] = React.useState<{ reservationId: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const data = useQuery(
    api.shortletPublicBooking.getPublicListing,
    embedToken ? { embedToken } : slug ? { slug } : 'skip'
  );
  React.useEffect(() => {
    if (!listingId && data?.listings?.length) setListingId(String(data.listings[0].listingId));
  }, [data, listingId]);

  const availability = useQuery(
    api.shortletPublicBooking.getPublicAvailability,
    listingId ? ({ embedToken, slug, listingId: listingId as any, from: checkIn, to: checkOut } as any) : 'skip'
  );
  const quote = useQuery(
    api.shortletPublicBooking.publicQuote,
    listingId && checkOut > checkIn
      ? ({ embedToken, slug, listingId: listingId as any, checkIn, checkOut, guests } as any)
      : 'skip'
  );
  const publicHold = useMutation(api.shortletPublicBooking.publicHold);
  const publicReserve = useMutation(api.shortletPublicBooking.publicReserve);

  const nightsUnavailable = (availability ?? []).some((n: any) => !n.available);

  const startBooking = async () => {
    setBusy(true); setError(null);
    try {
      const h = await publicHold({
        embedToken, slug, listingId: listingId as any, checkIn, checkOut, guests,
        guestEmail: guestEmail || undefined,
        idempotencyKey: `hold-${listingId}-${checkIn}-${checkOut}-${guests}-${guestEmail || 'anon'}`,
      });
      if ((h as any).replay) {
        setError('You already have these dates held — complete your details to finish.');
      }
      setHold(h);
    } catch (e: any) {
      setError(e?.message ?? 'Could not hold these dates.');
    } finally { setBusy(false); }
  };

  const submitReservation = async () => {
    setBusy(true); setError(null);
    try {
      const r = await publicReserve({
        holdId: hold.holdId,
        guestName: guestName || 'Guest',
        guestEmail,
        guestPhone: guestPhone || undefined,
        adults: guests,
        idempotencyKey: `res-${hold.holdId}`,
        consentAt: Date.now(),
      });
      setConfirmed({ reservationId: String((r as any).reservationId) });
    } catch (e: any) {
      setError(e?.message ?? 'Could not complete the reservation.');
      setHold(null);
    } finally { setBusy(false); }
  };

  if (confirmed) {
    return (
      <div className="p-6 text-center space-y-2">
        <div className="text-2xl">✅</div>
        <div className="text-lg font-semibold">Reservation request received</div>
        <p className="text-sm text-gray-500 max-w-md mx-auto">
          Reference <span className="font-mono">{confirmed.reservationId.slice(-8)}</span>. The operator will confirm your
          booking and send payment instructions. You will receive a secure guest link by email.
        </p>
      </div>
    );
  }

  const listing = (data?.listings ?? []).find((l: any) => String(l.listingId) === listingId);
  void data;

  return (
    <div className={`mx-auto ${compact ? 'max-w-2xl' : 'max-w-3xl'} space-y-4`}>
      {data && (
        <div className="text-center">
          <div className="text-xs uppercase tracking-wide text-emerald-600">Direct booking</div>
          <h1 className="text-xl font-semibold">{data.firmName ?? 'Book your stay'}</h1>
        </div>
      )}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</div>}

      {(data?.listings ?? []).length > 1 && (
        <div className="grid md:grid-cols-2 gap-3">
          {data?.listings.map((l: any) => (
            <button key={l.listingId} onClick={() => setListingId(String(l.listingId))}
              className={`text-left rounded-lg border p-3 ${String(l.listingId) === listingId ? 'border-emerald-600' : 'border-gray-200 dark:border-white/10'}`}>
              <div className="font-medium text-sm">{l.title}</div>
              <div className="text-xs text-gray-500">{l.bedrooms ?? '—'} bed · {l.bathrooms ?? '—'} bath · max {l.maxGuests ?? '—'} guests</div>
            </button>
          ))}
        </div>
      )}

      {listing && (
        <div className="rounded-lg border border-gray-200 dark:border-white/10 p-4">
          <div className="font-medium">{listing.title}</div>
          {listing.description && <p className="mt-1 text-sm text-gray-500">{listing.description}</p>}
          {listing.houseRules?.length ? (
            <div className="mt-2 text-xs text-gray-500">House rules: {listing.houseRules.join(' · ')}</div>
          ) : null}
          <div className="mt-2 text-xs text-gray-500">Check-in {listing.checkInTime ?? '14:00'} · Check-out {listing.checkOutTime ?? '11:00'}</div>
        </div>
      )}

      <div className="rounded-lg border border-gray-200 dark:border-white/10 p-4 space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
          <label>Check-in<input type="date" className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={checkIn} onChange={(e) => { const v = e.target.value; setCheckIn(v); if (v >= checkOut) setCheckOut(addDaysISO(v, 1)); }} /></label>
          <label>Check-out<input type="date" min={addDaysISO(checkIn, 1)} className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} /></label>
          <label>Guests<input type="number" min={1} max={12} className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={guests} onChange={(e) => setGuests(Math.max(1, parseInt(e.target.value || '1', 10)))} /></label>
        </div>
        {availability && nightsUnavailable && (
          <div className="text-xs text-amber-700 dark:text-amber-300">Some of these nights are already taken — adjust your dates.</div>
        )}
        {quote?.quote && (
          <div className="text-sm">
            <div className="font-medium">Quote (server-computed)</div>
            <ul className="mt-1 space-y-0.5 text-gray-600 dark:text-gray-300">
              {quote.quote.lines.map((line: any, i: number) => (
                <li key={i} className="flex justify-between"><span>{line.label}</span><span>{naira(line.amountKobo)}</span></li>
              ))}
            </ul>
            <div className="mt-1 flex justify-between font-semibold"><span>Total due</span><span>{naira(quote.quote.totalKobo)}</span></div>
            {quote.quote.refundableDepositKobo > 0 && (
              <div className="text-xs text-gray-500">Refundable security deposit {naira(quote.quote.refundableDepositKobo)} — held separately, not included in the total.</div>
            )}
          </div>
        )}
        {!hold ? (
          <button onClick={startBooking} disabled={busy || !listingId || nightsUnavailable || !quote?.quote}
            className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-white disabled:opacity-50">
            {busy ? 'Checking…' : 'Hold these dates and continue'}
          </button>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              Dates held for {Math.max(1, Math.round(((hold.expiresAt ?? 0) - Date.now()) / 60000))} minute(s) — complete your details.
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <label>Full name<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={guestName} onChange={(e) => setGuestName(e.target.value)} /></label>
              <label>Email<input type="email" className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} /></label>
              <label className="col-span-2">Phone (optional)<input className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} /></label>
            </div>
            <button onClick={submitReservation} disabled={busy || !guestEmail || !guestName}
              className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-white disabled:opacity-50">
              {busy ? 'Submitting…' : 'Submit reservation request'}
            </button>
          </div>
        )}
        <div className="text-[11px] text-gray-400">
          Payment is taken only after the operator confirms your booking. This page never stores card details.
        </div>
      </div>
    </div>
  );
};

export const HostedPage: React.FC<{ slug?: string }> = ({ slug: slugProp }) => {
  const slug = slugProp ?? (() => { try { return window.location.pathname.split('/')[2] ?? undefined; } catch { return undefined; } })();
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#0e0f13] text-gray-900 dark:text-gray-100 py-10 px-4">
      <BookingFlow slug={slug} />
    </div>
  );
};

export const Embed: React.FC<{ token?: string }> = ({ token: tokenProp }) => {
  const token = tokenProp ?? (() => { try { return window.location.pathname.split('/').pop() ?? undefined; } catch { return undefined; } })();
  return (
    <div className="bg-white dark:bg-[#12141a] text-gray-900 dark:text-gray-100 p-3">
      <BookingFlow embedToken={token} compact />
    </div>
  );
};

export const GuestPortal: React.FC = () => {
  const token = (() => { try { return decodeURIComponent(window.location.pathname.split('/').pop() ?? ''); } catch { return ''; } })();
  const data = useQuery(api.shortletPortal.getPortalData, token ? ({ token } as any) : 'skip');
  const reveal = useMutation(api.shortletPortal.revealAccessInfo);
  const [revealed, setRevealed] = React.useState<any>(null);
  const [error, setError] = React.useState<string | null>(null);
  if (!token) return <div className="p-6 text-sm text-gray-500">Missing portal link.</div>;
  if (error) return <div className="p-6 text-sm text-red-600">{error}</div>;
  if (!data) return <div className="p-6 text-sm text-gray-500">Loading your reservation…</div>;
  const n = (k?: number) => naira(k);
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#0e0f13] text-gray-900 dark:text-gray-100 py-8 px-4">
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="text-center">
          <div className="text-xs uppercase tracking-wide text-emerald-600">{data.listing.title}</div>
          <h1 className="text-xl font-semibold">Your stay · {data.checkIn} → {data.checkOut}</h1>
          <div className="text-xs text-gray-500">{data.nights} night(s) · status {data.status} · payment {data.amounts.paymentState}</div>
        </div>
        <div className="rounded-lg border p-4 text-sm space-y-1">
          <div className="flex justify-between"><span>Total due</span><span>{n(data.amounts.totalKobo)}</span></div>
          <div className="flex justify-between"><span>Paid</span><span>{n(data.amounts.paidKobo)}</span></div>
          <div className="flex justify-between"><span>Outstanding</span><span className="font-medium">{n(data.amounts.outstandingKobo)}</span></div>
          {data.amounts.depositKobo > 0 && <div className="flex justify-between text-gray-500"><span>Refundable deposit (held separately)</span><span>{n(data.amounts.depositKobo)}</span></div>}
        </div>
        <div className="rounded-lg border p-4 text-sm space-y-1">
          <div className="font-medium">Arrival</div>
          <div className="text-gray-600 dark:text-gray-300">Check-in from {data.listing.checkInTime ?? '14:00'} · check-out by {data.listing.checkOutTime ?? '11:00'}</div>
          {data.listing.directions && <div className="text-gray-600 dark:text-gray-300">{data.listing.directions}</div>}
          {data.listing.locationNote && <div className="text-gray-500 text-xs">{data.listing.locationNote}</div>}
        </div>
        {data.listing.houseRules?.length ? (
          <div className="rounded-lg border p-4 text-sm">
            <div className="font-medium">House rules</div>
            <ul className="list-disc ml-5 text-gray-600 dark:text-gray-300">{data.listing.houseRules.map((h: string, i: number) => <li key={i}>{h}</li>)}</ul>
          </div>
        ) : null}
        {data.duringStay.visible && (
          <div className="rounded-lg border p-4 text-sm space-y-2">
            <div className="font-medium">During your stay</div>
            <button onClick={async () => { try { setRevealed(await reveal({ token } as any)); } catch (e: any) { setError(e?.message ?? 'Could not reveal'); } }}
              className="rounded-lg border px-3 py-1.5 text-xs">Reveal Wi-Fi / access details</button>
            {revealed && (
              <div className="text-xs text-gray-600 dark:text-gray-300">
                {revealed.wifi && <div>Wi-Fi: {revealed.wifi}</div>}
                {revealed.access && <div>Access: {revealed.access}</div>}
              </div>
            )}
            {data.duringStay.emergencyContact && <div className="text-xs text-gray-500">Emergency: {data.duringStay.emergencyContact}</div>}
          </div>
        )}
        <div className="text-center text-[11px] text-gray-400">This link opens only your reservation. Access expires after checkout.</div>
      </div>
    </div>
  );
};
