/**
 * Interaction-event recorder (owner master brief §6.2): buffers
 * structured QA events and flushes them to the qa_interaction_events
 * ledger. Values must be pre-redacted by the caller — the recorder never
 * handles raw passwords/tokens (brief §6.3).
 */
import { QaClient, type QaEvent } from "./qaClient";

export type RecordableEvent = Partial<Omit<QaEvent, "runId" | "eventId" | "seq" | "startedAt">> & {
  testCaseId: string;
  eventType: string;
  result: QaEvent["result"];
};

export class EventRecorder {
  private seq = 0;
  private buffer: QaEvent[] = [];

  constructor(
    private qa: QaClient,
    private runId: string,
  ) {}

  async record(fields: RecordableEvent): Promise<void> {
    this.seq += 1;
    const event: QaEvent = {
      runId: this.runId,
      eventId: `${this.runId}-${fields.testCaseId}-${this.seq}-${Date.now().toString(36)}`,
      seq: this.seq,
      startedAt: Date.now(),
      ...fields,
    };
    this.buffer.push(event);
    if (this.buffer.length >= 10) await this.flush();
  }

  async flush(): Promise<void> {
    const batch = this.buffer.splice(0);
    if (batch.length) await this.qa.appendEvents(batch);
  }
}
