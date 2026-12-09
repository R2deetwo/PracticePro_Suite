/**
 * ROUND 1 — Workstream C4: the Court Orders card — the matter-detail
 * surface of the order lifecycle (docs/audit/court-orders.md).
 *
 * Read:   the visibility-filtered orders + their append-only event chains
 *         (useCourtOrders — the sanctioned reader);
 * Record: the standalone order capture (an order recorded apart from a
 *         sitting — madeOn free, window verbatim with the live engine
 *         preview, or a counsel-set manual deadline, or none);
 * Act:    the ONLY status transitions (complied / vacated / reactivated),
 *         each with the MANDATORY reason, through the sanctioned hooks.
 *
 * DETERMINISM on this surface: the order text is the lawyer's verbatim
 * dictation/typing (never re-worded, never composed here); the deadline a
 * verbatim window computes to is PREVIEWED by the SAME pure engine the
 * server's recompute-verify runs (computeOrderComplianceDeadline) — the
 * submit either matches it or the server refuses; a windowless order
 * surfaces the verify note and offers the manual deadline instead of a
 * guess (the cprWindows/limitationEngine honesty contract).
 */
import React, { useMemo, useState } from "react";
import { Badge, Button, Input, Select, Textarea } from "../ui";
import { useCourtOrders, useRecordCourtOrder, useUpdateCourtOrderStatus } from "../../hooks/useCourtOrders";
import { lagosToday } from "../../utils/lagosDate";
import { formatLagosDayKeyLong } from "../../utils/lagosDate";
import { computeOrderComplianceDeadline, ORDER_WINDOWLESS_VERIFY_NOTE } from "../../legal/courtOrderDeadlines";
import { orderDaysUntilDeadline } from "../../../convex/legalCourtReminderLogic";

interface CourtOrdersCardProps {
  matterId: string;
}

/** Status badge tone + label (the C1 vocabulary). */
function statusBadgeOf(status?: string | null): { tone: "success" | "warning" | "neutral"; label: string } {
  if (status === "complied") return { tone: "success", label: "Complied" };
  if (status === "vacated") return { tone: "neutral", label: "Vacated" };
  return { tone: "warning", label: "Active" };
}

/** The deadline chip: due label + days-until/overdue, never a guess. */
function deadlineChipOf(deadline?: string | null): { label: string; tone: "info" | "danger" | "neutral" } | null {
  if (!deadline) return null;
  const days = orderDaysUntilDeadline(String(deadline).slice(0, 10), lagosToday());
  if (Number.isNaN(days)) return null;
  const dateLabel = formatLagosDayKeyLong(String(deadline).slice(0, 10));
  if (days < 0) {
    const ago = days === -1 ? "1 day" : `${Math.abs(days)} days`;
    return { label: `Due ${dateLabel} — overdue by ${ago}`, tone: "danger" };
  }
  if (days === 0) return { label: `Due today (${dateLabel})`, tone: "danger" };
  if (days === 1) return { label: `Due tomorrow (${dateLabel})`, tone: "info" };
  return { label: `Due ${dateLabel} — ${days} days`, tone: "info" };
}

const ORDER_TYPE_PRESETS = ["Order", "Ruling", "Judgment", "Direction", "Decree"];

export const CourtOrdersCard: React.FC<CourtOrdersCardProps> = ({ matterId }) => {
  const { orders, events, overflow } = useCourtOrders(matterId);
  const recordOrder = useRecordCourtOrder();
  const updateStatus = useUpdateCourtOrderStatus();
  const [showRecordForm, setShowRecordForm] = useState(false);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [transitionFor, setTransitionFor] = useState<{ orderId: string; toStatus: "complied" | "vacated" | "active" } | null>(null);
  const [transitionDate, setTransitionDate] = useState("");
  const [transitionReason, setTransitionReason] = useState("");

  // ── the standalone record form state ──────────────────────────────────
  const [form, setForm] = useState({
    orderType: "Order",
    description: "",
    madeOn: lagosToday(),
    windowDays: "",
    counting: "days" as "days" | "months",
    manualDeadline: "",
  });

  // The live verbatim-window preview — the SAME engine the server verifies with.
  const windowPreview = useMemo(() => {
    const days = Number(form.windowDays);
    if (!form.windowDays || !Number.isInteger(days) || days < 1 || !form.counting) return null;
    try {
      return computeOrderComplianceDeadline({ madeOn: form.madeOn, windowDays: days, counting: form.counting });
    } catch {
      return { status: "error" as const };
    }
  }, [form.windowDays, form.counting, form.madeOn]);

  const canSubmit =
    form.description.trim().length > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.madeOn) &&
    (!form.windowDays || (windowPreview && windowPreview.status === "computed")) &&
    (!form.manualDeadline || /^\d{4}-\d{2}-\d{2}$/.test(form.manualDeadline));

  const submitOrder = async () => {
    if (!canSubmit || busy) return;
    setBusy(true);
    try {
      const windowDays = form.windowDays ? Number(form.windowDays) : null;
      await recordOrder({
        matterId,
        orderType: form.orderType.trim() || undefined,
        description: form.description,
        madeOn: form.madeOn,
        windowDays: windowDays && windowDays > 0 ? windowDays : null,
        counting: windowDays && windowDays > 0 ? form.counting : null,
        manualDeadline: form.manualDeadline || undefined,
        source: "matter_detail",
      });
      setShowRecordForm(false);
      setForm({
        orderType: "Order",
        description: "",
        madeOn: lagosToday(),
        windowDays: "",
        counting: "days",
        manualDeadline: "",
      });
    } catch {
      // The hook surfaces the toast; nothing landed (atomic server refusal).
    } finally {
      setBusy(false);
    }
  };

  const submitTransition = async (order: { _id: string; status?: string | null }) => {
    if (!transitionFor || !transitionReason.trim() || busy) return;
    setBusy(true);
    try {
      await updateStatus({
        matterId,
        orderId: order._id,
        fromStatus: String(order.status || "active"),
        toStatus: transitionFor.toStatus,
        reason: transitionReason,
        compliedOn: transitionFor.toStatus === "complied" ? transitionDate : undefined,
      });
      setTransitionFor(null);
      setTransitionDate("");
      setTransitionReason("");
    } catch {
      // surfaced; the stale-state guard means the row was already moved.
    } finally {
      setBusy(false);
    }
  };

  const eventsByOrder = useMemo(() => {
    const map = new Map<string, typeof events>();
    for (const event of events) {
      const key = String(event.orderId || "");
      const list = map.get(key) ?? [];
      list.push(event);
      map.set(key, list);
    }
    return map;
  }, [events]);

  const activeCount = orders.filter((o) => (o.status || "active") === "active").length;
  const overdueCount = orders.filter((o) => {
    if ((o.status || "active") !== "active") return false;
    const days = orderDaysUntilDeadline(String(o.complianceDeadline || "").slice(0, 10), lagosToday());
    return !Number.isNaN(days) && days < 0;
  }).length;

  return (
    <div className="rounded-lg border border-hairline bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
        <h3 className="text-sm font-bold text-strong">Court Orders</h3>
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {activeCount > 0 ? <Badge tone="warning" size="sm">{activeCount} active</Badge> : null}
          {overdueCount > 0 ? <Badge tone="danger" size="sm">{overdueCount} overdue</Badge> : null}
          <Button variant="secondary" size="sm" type="button" onClick={() => setShowRecordForm((v) => !v)}>
            {showRecordForm ? "Close" : "Record order"}
          </Button>
        </div>
      </div>

      {/* The A3 discipline: truncation is never silent. */}
      {overflow ? (
        <p className="mb-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
          This matter carries more than 500 court orders — showing the 500 most recent. Archive concluded matters to see older rows.
        </p>
      ) : null}

      {orders.length === 0 && !showRecordForm ? (
        <p className="text-xs text-subtle">
          No court orders recorded yet. Record the order the court made — its own compliance window and deadline — and the matter's lawyers get the 7 / 2 / 0-day and overdue reminders.
        </p>
      ) : null}

      {/* ── the standalone record form ── */}
      {showRecordForm ? (
        <div className="mb-3 space-y-2 rounded border border-hairline p-3 dark:border-zinc-700">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              label="Order type"
              value={form.orderType}
              onChange={(e) => setForm({ ...form, orderType: e.target.value })}
              list="court-order-type-presets"
              placeholder="Order / Ruling / Judgment"
              inputClassName="text-sm"
            />
            <datalist id="court-order-type-presets">
              {ORDER_TYPE_PRESETS.map((preset) => (
                <option key={preset} value={preset} />
              ))}
            </datalist>
            <Input
              type="date"
              label="Order made on"
              value={form.madeOn}
              onChange={(e) => setForm({ ...form, madeOn: e.target.value })}
              inputClassName="text-sm"
            />
          </div>
          <Textarea
            label="The order — verbatim"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            rows={3}
            placeholder="Type or paste the order exactly as the court made it — never re-worded."
          />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Input
              type="number"
              label="Window (the court's own term)"
              value={form.windowDays}
              onChange={(e) => setForm({ ...form, windowDays: e.target.value })}
              placeholder="30"
              min={1}
              inputClassName="text-sm"
            />
            <Select
              label="Counting"
              value={form.counting}
              onChange={(e) => setForm({ ...form, counting: e.target.value as "days" | "months" })}
              selectClassName="h-[38px] text-sm"
            >
              <option value="days">days</option>
              <option value="months">months</option>
            </Select>
            <Input
              type="date"
              label="Or set deadline manually"
              value={form.manualDeadline}
              onChange={(e) => setForm({ ...form, manualDeadline: e.target.value })}
              inputClassName="text-sm"
              hint="Counsel's own date — no window needed"
            />
            <div className="flex items-end">
              <Button variant="primary" size="sm" type="button" disabled={!canSubmit || busy} onClick={() => void submitOrder()}>
                Save order
              </Button>
            </div>
          </div>
          {windowPreview?.status === "computed" ? (
            <p className="text-xs font-medium text-status-info">
              Computed deadline: {formatLagosDayKeyLong(windowPreview.deadlineDayKey)} — verified by the same calculator on save.
            </p>
          ) : null}
          {windowPreview && "status" in windowPreview && windowPreview.status === "error" ? (
            <p className="text-xs font-medium text-status-danger">That window is not computable — check the number and counting.</p>
          ) : null}
          {windowPreview === null && !form.manualDeadline && form.description.trim() ? (
            <p className="text-xs text-subtle">{ORDER_WINDOWLESS_VERIFY_NOTE}</p>
          ) : null}
        </div>
      ) : null}

      {/* ── the orders list ── */}
      <ol className="space-y-2">
        {orders.map((order) => {
          const badge = statusBadgeOf(order.status);
          const chip = deadlineChipOf(order.complianceDeadline);
          const chain = eventsByOrder.get(String(order._id)) ?? [];
          const expanded = expandedOrderId === String(order._id);
          const transitioning = transitionFor?.orderId === String(order._id);
          return (
            <li key={String(order._id)} className="rounded border border-hairline p-2.5 dark:border-zinc-700">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <Badge tone={badge.tone} size="sm">{badge.label}</Badge>
                <span className="text-xs font-bold text-strong">{order.orderType || "Order"}</span>
                <span className="text-2xs text-subtle">
                  made {formatLagosDayKeyLong(String(order.madeOn || "").slice(0, 10))}
                </span>
                {order.recordedByName ? <span className="text-2xs text-subtle">— {order.recordedByName}</span> : null}
              </div>
              <p className={`mt-1 break-words text-xs text-body ${expanded ? "" : "line-clamp-2"}`}>
                {order.description}
              </p>
              {chip ? (
                <p className={`mt-1 text-xs font-semibold ${chip.tone === "danger" ? "text-status-danger" : "text-status-info"}`}>
                  {chip.label}
                </p>
              ) : (
                <p className="mt-1 text-xs text-subtle">No compliance deadline tracked</p>
              )}

              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Button variant="ghost" size="sm" type="button" onClick={() => setExpandedOrderId(expanded ? null : String(order._id))}>
                  {expanded ? "Hide history" : `History (${chain.length})`}
                </Button>
                {(order.status || "active") === "active" ? (
                  <>
                    <Button
                      variant="ghost" size="sm" type="button"
                      onClick={() => {
                        setTransitionFor({ orderId: String(order._id), toStatus: "complied" });
                        setTransitionDate(lagosToday());
                      }}
                    >
                      Mark complied
                    </Button>
                    <Button
                      variant="ghost" size="sm" type="button"
                      onClick={() => setTransitionFor({ orderId: String(order._id), toStatus: "vacated" })}
                    >
                      Vacate
                    </Button>
                  </>
                ) : (order.status === "complied" || order.status === "vacated") ? (
                  <Button
                    variant="ghost" size="sm" type="button"
                    onClick={() => setTransitionFor({ orderId: String(order._id), toStatus: "active" })}
                  >
                    {order.status === "complied" ? "Wrongly marked — reactivate" : "Reactivate"}
                  </Button>
                ) : null}
              </div>

              {expanded ? (
                <ol className="mt-2 space-y-1 border-t border-hairline pt-2 dark:border-zinc-700">
                  {chain.map((event) => (
                    <li key={String(event._id)} className="text-2xs text-subtle">
                      <span className="font-semibold">
                        {event.fromStatus ? `${event.fromStatus} → ${event.toStatus}` : `born ${event.toStatus}`}
                      </span>
                      {" "}· {event.reason}
                      {event.actorName ? ` — ${event.actorName}` : ""}
                      {event.compliedOn ? ` (complied ${formatLagosDayKeyLong(String(event.compliedOn).slice(0, 10))})` : ""}
                    </li>
                  ))}
                </ol>
              ) : null}

              {transitioning && transitionFor ? (
                <div className="mt-2 space-y-2 rounded border border-hairline p-2 dark:border-zinc-700">
                  {transitionFor.toStatus === "complied" ? (
                    <Input
                      type="date"
                      label="Complied on"
                      value={transitionDate}
                      onChange={(e) => setTransitionDate(e.target.value)}
                      inputClassName="text-sm"
                    />
                  ) : null}
                  <Input
                    label={`Reason (required — the status never changes silently)`}
                    value={transitionReason}
                    onChange={(e) => setTransitionReason(e.target.value)}
                    placeholder={
                      transitionFor.toStatus === "complied"
                        ? "e.g. Written address filed and served on…"
                        : transitionFor.toStatus === "vacated"
                          ? "e.g. Set aside on review on…"
                          : "e.g. Wrongly marked complied — the filing was a draft"
                    }
                    inputClassName="text-sm"
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary" size="sm" type="button"
                      disabled={!transitionReason.trim() || busy}
                      onClick={() => void submitTransition(order)}
                    >
                      {transitionFor.toStatus === "complied" ? "Record compliance" : transitionFor.toStatus === "vacated" ? "Vacate order" : "Reactivate order"}
                    </Button>
                    <Button
                      variant="secondary" size="sm" type="button"
                      onClick={() => {
                        setTransitionFor(null);
                        setTransitionReason("");
                        setTransitionDate("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

export default CourtOrdersCard;
