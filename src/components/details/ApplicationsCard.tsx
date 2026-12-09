/**
 * ROUND 2 — Workstream D2: the matter's Applications card — the structured
 * record of what the firm has filed, with its append-only status chain
 * (the C4 Court Orders card's sibling, the same disciplines):
 *
 *   - the list reads through the sanctioned family (useApplications) — the
 *     server-ordered, visibility-filtered rows + their event chains;
 *   - the standalone record form births 'pending' applications (the
 *     description is the lawyer's VERBATIM text; the return date is the
 *     court's own date, recorded as given — never computed, never guessed);
 *   - the transitions (decided / withdrawn / reinstated) always demand the
 *     MANDATORY reason and pass the stale-state guard (fromStatus);
 *   - the non-silent overflow notice when the server caps the read at 500;
 *   - every control on the ui primitives (ADR-0004).
 */
import React, { useMemo, useState } from "react";
import { Badge, Button, Input, Select, Textarea } from "../ui";
import { useApplications, useRecordApplication, useUpdateApplicationStatus } from "../../hooks/useApplications";
import { lagosToday, formatLagosDayKeyLong } from "../../utils/lagosDate";

interface ApplicationsCardProps {
  matterId: string;
}

/** Status badge tone + label (the D2 vocabulary). */
function statusBadgeOf(status?: string | null): { tone: "success" | "warning" | "neutral"; label: string } {
  if (status === "decided") return { tone: "success", label: "Decided" };
  if (status === "withdrawn") return { tone: "neutral", label: "Withdrawn" };
  return { tone: "warning", label: "Pending" };
}

const APPLICATION_TYPE_PRESETS = [
  "Motion on Notice",
  "Ex Parte",
  "Originating Motion",
  "Summon",
  "Bail Application",
  "Garnishee Application",
];

export const ApplicationsCard: React.FC<ApplicationsCardProps> = ({ matterId }) => {
  const { applications, events, overflow } = useApplications(matterId);
  const recordApplication = useRecordApplication();
  const updateStatus = useUpdateApplicationStatus();
  const [showRecordForm, setShowRecordForm] = useState(false);
  const [expandedApplicationId, setExpandedApplicationId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [transitionFor, setTransitionFor] = useState<{ applicationId: string; toStatus: "decided" | "withdrawn" | "pending" } | null>(null);
  const [transitionDate, setTransitionDate] = useState("");
  const [transitionOutcome, setTransitionOutcome] = useState("");
  const [transitionReason, setTransitionReason] = useState("");

  // ── the standalone record form state ──────────────────────────────────
  const [form, setForm] = useState({
    applicationType: "Motion on Notice",
    description: "",
    filedOn: lagosToday(),
    returnDate: "",
  });

  const canSubmit =
    form.description.trim().length > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.filedOn) &&
    (!form.returnDate || /^\d{4}-\d{2}-\d{2}$/.test(form.returnDate));

  const submitApplication = async () => {
    if (!canSubmit || busy) return;
    setBusy(true);
    try {
      await recordApplication({
        matterId,
        applicationType: form.applicationType.trim() || undefined,
        description: form.description,
        filedOn: form.filedOn,
        returnDate: form.returnDate || undefined,
        source: "matter_detail",
      });
      setShowRecordForm(false);
      setForm({
        applicationType: "Motion on Notice",
        description: "",
        filedOn: lagosToday(),
        returnDate: "",
      });
    } catch {
      // The server's verbatim rejection; nothing landed (atomic refusal).
    } finally {
      setBusy(false);
    }
  };

  const submitTransition = async (application: { _id: string; status?: string | null }) => {
    if (!transitionFor || !transitionReason.trim() || busy) return;
    setBusy(true);
    try {
      await updateStatus({
        matterId,
        applicationId: application._id,
        fromStatus: String(application.status || "pending"),
        toStatus: transitionFor.toStatus,
        reason: transitionReason,
        decidedOn: transitionFor.toStatus === "decided" ? transitionDate || undefined : undefined,
        outcome: transitionFor.toStatus === "decided" ? transitionOutcome || undefined : undefined,
      });
      setTransitionFor(null);
      setTransitionDate("");
      setTransitionOutcome("");
      setTransitionReason("");
    } catch {
      // surfaced; the stale-state guard means the row was already moved.
    } finally {
      setBusy(false);
    }
  };

  const eventsByApplication = useMemo(() => {
    const map = new Map<string, typeof events>();
    for (const event of events) {
      const key = String(event.applicationId || "");
      const list = map.get(key) ?? [];
      list.push(event);
      map.set(key, list);
    }
    return map;
  }, [events]);

  const pendingCount = applications.filter((a) => (a.status || "pending") === "pending").length;

  return (
    <div className="rounded-lg border border-hairline bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-100">Applications</h3>
          <Badge tone="neutral" size="sm">{applications.length} filed</Badge>
          {pendingCount > 0 ? (
            <Badge tone="warning" size="sm">{pendingCount} pending</Badge>
          ) : null}
        </div>
        <Button variant="secondary" size="sm" type="button" onClick={() => setShowRecordForm((v) => !v)}>
          {showRecordForm ? "Close" : "+ Record application"}
        </Button>
      </div>

      {overflow ? (
        <p role="status" className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
          Showing the 500 most recent applications — this matter has more. Ask an administrator for the full export.
        </p>
      ) : null}

      {showRecordForm ? (
        <div className="mb-4 space-y-2 rounded-md border border-hairline bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-800/50">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Select
              label="Application type"
              value={form.applicationType}
              onChange={(e) => setForm({ ...form, applicationType: e.target.value })}
              selectClassName="h-[38px] text-sm"
            >
              {Array.from(new Set([...APPLICATION_TYPE_PRESETS, form.applicationType])).map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </Select>
            <Input
              type="date"
              label="Filed on"
              value={form.filedOn}
              onChange={(e) => setForm({ ...form, filedOn: e.target.value })}
              inputClassName="h-[38px] text-sm"
            />
            <Input
              type="date"
              label="Return date (optional)"
              value={form.returnDate}
              onChange={(e) => setForm({ ...form, returnDate: e.target.value })}
              inputClassName="h-[38px] text-sm"
              hint="The court's own date — recorded as given"
            />
          </div>
          <Textarea
            label="The application — verbatim"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            rows={3}
            placeholder="Type or dictate the application exactly as filed — what was moved and on what grounds."
          />
          <div className="flex justify-end">
            <Button variant="primary" size="sm" type="button" disabled={!canSubmit || busy} onClick={submitApplication}>
              Record application
            </Button>
          </div>
        </div>
      ) : null}

      {applications.length === 0 ? (
        <p className="text-xs text-subtle">No applications recorded on this matter yet.</p>
      ) : (
        <ul className="space-y-2">
          {applications.map((application) => {
            const badge = statusBadgeOf(application.status);
            const chain = eventsByApplication.get(String(application._id)) ?? [];
            const expanded = expandedApplicationId === String(application._id);
            const isActive = (application.status || "pending") === "pending";
            return (
              <li key={String(application._id)} className="rounded-md border border-hairline p-3 dark:border-zinc-800">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge tone={badge.tone} size="sm">{badge.label}</Badge>
                    <span className="min-w-0 max-w-full truncate text-sm font-bold text-slate-800 dark:text-zinc-100">
                      {application.applicationType || "Application"}
                    </span>
                    <span className="text-2xs text-subtle">filed {formatLagosDayKeyLong(String(application.filedOn || "").slice(0, 10))}</span>
                    {application.returnDate ? (
                      <span className="text-2xs text-subtle">· return {formatLagosDayKeyLong(String(application.returnDate).slice(0, 10))}</span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1">
                    {isActive ? (
                      <>
                        <Button variant="ghost" size="sm" type="button" onClick={() => { setTransitionFor({ applicationId: String(application._id), toStatus: "decided" }); setTransitionDate(String(application.filedOn || "")); }}>Decide</Button>
                        <Button variant="ghost" size="sm" type="button" onClick={() => setTransitionFor({ applicationId: String(application._id), toStatus: "withdrawn" })}>Withdraw</Button>
                      </>
                    ) : (
                      <Button variant="ghost" size="sm" type="button" onClick={() => setTransitionFor({ applicationId: String(application._id), toStatus: "pending" })}>Reopen</Button>
                    )}
                    <Button variant="ghost" size="sm" type="button" onClick={() => setExpandedApplicationId(expanded ? null : String(application._id))}>
                      {expanded ? "Hide history" : "History"}
                    </Button>
                  </div>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-xs text-slate-600 dark:text-zinc-300">{application.description}</p>
                {application.status === "decided" && application.outcome ? (
                  <p className="mt-2 whitespace-pre-wrap break-words rounded-md bg-slate-50 p-2 text-xs text-slate-600 dark:bg-zinc-800/50 dark:text-zinc-300">
                    <span className="font-bold">Ruling: </span>{application.outcome}
                    {application.decidedOn ? <span className="text-subtle"> · {formatLagosDayKeyLong(String(application.decidedOn).slice(0, 10))}</span> : null}
                  </p>
                ) : null}

                {transitionFor && transitionFor.applicationId === String(application._id) ? (
                  <div className="mt-2 space-y-2 rounded-md border border-hairline bg-slate-50 p-2 dark:border-zinc-800 dark:bg-zinc-800/50">
                    {transitionFor.toStatus === "decided" ? (
                      <>
                        <Input
                          type="date"
                          label="Decided on"
                          value={transitionDate}
                          onChange={(e) => setTransitionDate(e.target.value)}
                          inputClassName="h-[38px] text-sm"
                        />
                        <Textarea
                          label="The ruling — verbatim (optional)"
                          value={transitionOutcome}
                          onChange={(e) => setTransitionOutcome(e.target.value)}
                          rows={2}
                          placeholder="What the court ruled — recorded exactly as delivered."
                        />
                      </>
                    ) : null}
                    <Textarea
                      label="Reason (required)"
                      value={transitionReason}
                      onChange={(e) => setTransitionReason(e.target.value)}
                      rows={2}
                      placeholder="An application's status never changes silently."
                    />
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" type="button" onClick={() => setTransitionFor(null)}>Cancel</Button>
                      <Button
                        variant="primary"
                        size="sm"
                        type="button"
                        disabled={!transitionReason.trim() || busy}
                        onClick={() => submitTransition(application)}
                      >
                        Confirm
                      </Button>
                    </div>
                  </div>
                ) : null}

                {expanded ? (
                  <ol className="mt-2 space-y-1 border-t border-hairline pt-2 dark:border-zinc-800">
                    {chain.map((event) => (
                      <li key={String(event._id)} className="text-2xs text-subtle">
                        {event.fromStatus ? `${event.fromStatus} → ${event.toStatus}` : `recorded (${event.toStatus})`}
                        {" — "}“{event.reason}”
                        {event.decidedOn ? ` · decided ${formatLagosDayKeyLong(String(event.decidedOn).slice(0, 10))}` : ""}
                        {event.actorName ? ` · ${event.actorName}` : ""}
                        {" · "}
                        {String(event.createdAt || "").slice(0, 10)}
                      </li>
                    ))}
                  </ol>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
