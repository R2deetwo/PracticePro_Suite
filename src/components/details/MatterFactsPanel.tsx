import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../contexts/AuthContext';
import { Button, Input, Select, Textarea } from '../ui';
import {
  buildFactChronology,
  type FactCategory,
  type FactSourceType,
  type MatterFactRecord,
} from '../../legal/matterFacts';

interface MatterFactsPanelProps {
  matterId: string;
}

const CATEGORY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All categories' },
  { value: 'commencement', label: 'Commencement' },
  { value: 'agreement', label: 'Agreement' },
  { value: 'possession', label: 'Possession' },
  { value: 'payment', label: 'Payment' },
  { value: 'party_identity', label: 'Party identity' },
  { value: 'property_detail', label: 'Property detail' },
  { value: 'procedural_event', label: 'Procedural event' },
  { value: 'deadline_trigger', label: 'Deadline trigger' },
  { value: 'allegation', label: 'Allegation' },
  { value: 'admission', label: 'Admission' },
  { value: 'other', label: 'Other' },
];

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All statuses' },
  { value: 'VERIFIED', label: 'Verified' },
  { value: 'DISPUTED', label: 'Disputed' },
  { value: 'REQUIRES_CONFIRMATION', label: 'Requires confirmation' },
  { value: 'EXTRACTED', label: 'AI extracted' },
  { value: 'UNREVIEWED', label: 'Unreviewed' },
  { value: 'CORRECTED', label: 'Corrected' },
  { value: 'SUPERSEDED', label: 'Superseded' },
  { value: 'REJECTED', label: 'Rejected' },
];

const SOURCE_OPTIONS: Array<{ value: FactSourceType; label: string }> = [
  { value: 'dictation', label: 'Intelligent dictation' },
  { value: 'client_instruction', label: 'Client instructions' },
  { value: 'contract_agreement', label: 'Contract / Agreement' },
  { value: 'court_process', label: 'Court process' },
  { value: 'witness_statement', label: 'Witness statement' },
  { value: 'affidavit', label: 'Affidavit' },
  { value: 'opposing_correspondence', label: 'Opposing correspondence' },
  { value: 'attendance_note', label: 'Attendance note' },
];

export const MatterFactsPanel: React.FC<MatterFactsPanelProps> = ({ matterId }) => {
  const { bearerToken, currentUser } = useAuth();
  const sessionArgs = {
    userEmail: currentUser?.email || undefined,
    sessionToken: bearerToken ?? undefined,
  };

  const factsRaw = useQuery(api.matterFacts.listMatterFacts, {
    matterId,
    ...sessionArgs,
  });

  const extractFacts = useMutation(api.matterFacts.extractMatterFactsFromInput);
  const reviewFact = useMutation(api.matterFacts.reviewMatterFact);
  const correctFact = useMutation(api.matterFacts.correctOrSupersedeFact);

  const [viewMode, setViewMode] = useState<'ledger' | 'chronology'>('ledger');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchText, setSearchText] = useState<string>('');
  const [dictationText, setDictationText] = useState<string>('');
  const [sourceRef, setSourceRef] = useState<string>('Counsel dictation');
  const [sourceType, setSourceType] = useState<FactSourceType>('dictation');
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [correctionText, setCorrectionText] = useState<string>('');
  const [correctionReason, setCorrectionReason] = useState<string>('');

  const facts: MatterFactRecord[] = useMemo(() => {
    if (!Array.isArray(factsRaw)) return [];
    return factsRaw.map((f: any) => ({
      ...f,
      id: String(f._id),
      category: f.category as FactCategory,
      sourceType: f.sourceType as FactSourceType,
      contradictsFactIds: f.contradictsFactIds || [],
      provenanceLinks: f.provenanceLinks || [],
    }));
  }, [factsRaw]);

  const filteredFacts = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return facts.filter((f) => {
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
      if (q && !`${f.statement} ${f.sourceRef} ${f.entityName || ''}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [facts, statusFilter, categoryFilter, searchText]);

  const chronology = useMemo(() => buildFactChronology(filteredFacts), [filteredFacts]);

  const handleExtract = async () => {
    if (!dictationText.trim()) return;
    setBusy('extract');
    setFeedback(null);
    try {
      const res: any = await extractFacts({
        matterId,
        text: dictationText.trim(),
        sourceRef: sourceRef.trim() || 'Counsel dictation',
        defaultSourceType: sourceType,
        ...sessionArgs,
      });
      setFeedback(`Extracted ${res?.insertedCount ?? 0} candidate fact(s) (${res?.skippedDuplicates ?? 0} duplicate(s) skipped).`);
      setDictationText('');
    } catch (err: any) {
      setFeedback(err?.message || 'Could not extract candidate facts.');
    } finally {
      setBusy(null);
    }
  };

  const handleReview = async (factId: string, action: 'verify' | 'dispute' | 'reject') => {
    setBusy(`${action}:${factId}`);
    setFeedback(null);
    try {
      await reviewFact({ factId, action, ...sessionArgs });
    } catch (err: any) {
      setFeedback(err?.message || `Failed to ${action} fact.`);
    } finally {
      setBusy(null);
    }
  };

  const handleSubmitCorrection = async (factId: string) => {
    if (!correctionText.trim() || !correctionReason.trim()) {
      setFeedback('Enter both corrected statement and reason.');
      return;
    }
    setBusy(`correct:${factId}`);
    setFeedback(null);
    try {
      await correctFact({
        factId,
        newStatement: correctionText.trim(),
        reason: correctionReason.trim(),
        mode: 'CORRECTED',
        ...sessionArgs,
      });
      setCorrectingId(null);
      setCorrectionText('');
      setCorrectionReason('');
      setFeedback('Fact corrected non-destructively; original record preserved.');
    } catch (err: any) {
      setFeedback(err?.message || 'Could not correct fact.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Matter Facts Ledger & Intelligent Dictation</h3>
            <p className="text-xs text-muted">
              Distinguishes verified facts, source-verified documents, unverified assertions, and disputed claims.
            </p>
          </div>
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'ledger' ? 'primary' : 'secondary'}
              onClick={() => setViewMode('ledger')}
            >
              Facts Ledger ({filteredFacts.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'chronology' ? 'primary' : 'secondary'}
              onClick={() => setViewMode('chronology')}
            >
              Chronology ({chronology.length})
            </Button>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Select
            label="Source type"
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value as FactSourceType)}
            options={SOURCE_OPTIONS}
          />
          <Input
            label="Source reference"
            value={sourceRef}
            onChange={(e) => setSourceRef(e.target.value)}
            placeholder="e.g. Tenancy Agreement p. 2, Client Call 29 Dec"
          />
        </div>

        <Textarea
          label="Dictate or paste factual instructions"
          value={dictationText}
          onChange={(e) => setDictationText(e.target.value)}
          placeholder="e.g. Client says the tenancy started in January 2022, but the agreement produced by the landlord states February 2022..."
          className="min-h-20"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            size="sm"
            variant="primary"
            loading={busy === 'extract'}
            disabled={!dictationText.trim()}
            onClick={handleExtract}
          >
            Extract candidate facts
          </Button>
          {feedback ? <span className="text-xs text-muted">{feedback}</span> : null}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <Input
          placeholder="Search facts or sources..."
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
        />
        <Select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          options={CATEGORY_OPTIONS}
        />
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          options={STATUS_OPTIONS}
        />
      </div>

      {viewMode === 'chronology' ? (
        <div className="space-y-2">
          {chronology.length === 0 ? (
            <div className="rounded-lg border border-border bg-card p-4 text-xs text-muted">
              No active facts to display in chronology.
            </div>
          ) : (
            chronology.map((c) => (
              <div key={c.factId} className="rounded-lg border border-border bg-card p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">{c.dateLabel}</span>
                  <span className="text-muted">
                    {c.category} · {c.status} · {c.evidentialStatus}
                    {c.hasConflict ? ' · CONFLICT/DISPUTED' : ''}
                  </span>
                </div>
                <div className="text-foreground">{c.statement}</div>
                <div className="text-muted">Source: {c.sourceType} — {c.sourceRef}</div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredFacts.length === 0 ? (
            <div className="rounded-lg border border-border bg-card p-4 text-xs text-muted">
              No facts recorded for this filter. Dictate or paste instructions above to extract structured facts.
            </div>
          ) : (
            filteredFacts.map((f) => (
              <div key={f.id} className="rounded-lg border border-border bg-card p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold uppercase tracking-wide text-foreground">
                    {f.category} · {f.status}
                  </span>
                  <span className="text-muted">
                    {f.evidentialStatus}
                    {f.eventDateISO ? ` · ${f.datePrecision === 'approximate' ? `Approx. ${f.eventDateISO.slice(0, 7)}` : f.eventDateISO}` : ''}
                  </span>
                </div>
                <p className="text-sm text-foreground">{f.statement}</p>
                <div className="text-muted">
                  Source: {f.sourceType} · {f.sourceRef}
                  {f.provenanceLinks.length > 1 ? ` (+${f.provenanceLinks.length - 1} more source(s))` : ''}
                  {f.correctionReason ? ` · Correction: ${f.correctionReason}` : ''}
                </div>
                {f.status !== 'SUPERSEDED' && f.status !== 'CORRECTED' ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      loading={busy === `verify:${f.id}`}
                      onClick={() => handleReview(f.id, 'verify')}
                    >
                      Verify
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      loading={busy === `dispute:${f.id}`}
                      onClick={() => handleReview(f.id, 'dispute')}
                    >
                      Mark disputed
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setCorrectingId(f.id);
                        setCorrectionText(f.statement);
                        setCorrectionReason('');
                      }}
                    >
                      Correct
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      loading={busy === `reject:${f.id}`}
                      onClick={() => handleReview(f.id, 'reject')}
                    >
                      Reject
                    </Button>
                  </div>
                ) : null}

                {correctingId === f.id ? (
                  <div className="space-y-2 border-t border-border pt-2">
                    <Textarea
                      label="Corrected statement"
                      value={correctionText}
                      onChange={(e) => setCorrectionText(e.target.value)}
                    />
                    <Input
                      label="Reason for correction (audit trail)"
                      value={correctionReason}
                      onChange={(e) => setCorrectionReason(e.target.value)}
                      placeholder="e.g. Confirmed against executed Deed of Assignment"
                    />
                    <div className="flex gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        loading={busy === `correct:${f.id}`}
                        onClick={() => handleSubmitCorrection(f.id)}
                      >
                        Save correction
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setCorrectingId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
