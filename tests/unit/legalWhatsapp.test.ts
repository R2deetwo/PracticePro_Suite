/**
 * ROUND 49 (owner spec 2026-12-03) — Legal-side WhatsApp integration parity.
 *
 * ZERO live gateway calls: this file pins the PURE logic modules
 * (convex/legalCourtReminderLogic.ts, src/utils/legalMessageTemplates.ts) and
 * uses source-scan contracts (the repo's established pattern) for the
 * scheduler/manual-send wiring — nothing here ever touches Chakra, Meta,
 * fetch or the network.
 *
 * Pins:
 *  • 7/3/1-day court date reminder scheduling with dedup keys that include
 *    matterId + hearingDate + offsetDays + recipient (re-save never
 *    double-sends; a MOVED hearing re-arms).
 *  • STRICT client-only recipient safeguards — automated client reminders
 *    resolve EXCLUSIVELY from matter.clientId's own contact record; opposing
 *    parties / opposing counsel are unreachable by construction.
 *  • Client-safe templates (reminder / post-court adjournment update /
 *    filing / fee milestone) + Nigerian phone normalization + graceful
 *    missing-phone handling.
 *  • Matter-linked audit logging (automation_logs.matterId + matterTitle)
 *    and the Sent-tab matter chip.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

import {
  COURT_REMINDER_OFFSETS,
  resolveClientRecipient,
  legacyCourtReminderDedupKey,
  courtReminderDedupKey,
  hearingDayKey,
  hearingDateLabel,
  buildClientCourtReminderMessage,
  buildLawyerCourtReminderMessage,
} from '../../convex/legalCourtReminderLogic';
import {
  buildCourtDateReminderTemplate,
  buildPostCourtUpdateTemplate,
  buildMilestoneUpdateTemplate,
  clientSafeCourtSummary,
  clientWhatsAppNumber,
} from '../../src/utils/legalMessageTemplates';

describe('ROUND 49 — court reminder offsets & dedup keys (pure)', () => {
  it('ships the 7 / 3 / 1-day milestone ladder', () => {
    expect(COURT_REMINDER_OFFSETS).toEqual([7, 3, 1]);
  });

  it('the dedup key includes matterId + hearingDate + offsetDays + recipient', () => {
    const key = courtReminderDedupKey({
      matterId: 'm_1',
      hearingDayKey: '2026-12-04',
      offsetDays: 3,
      recipientKey: 'client:2348012345678',
    });
    expect(key).toContain('matter:m_1');
    expect(key).toContain('hearing:2026-12-04');
    expect(key).toContain('offset:3');
    expect(key).toContain('to:client:2348012345678');
    // Different recipient → different key (per-recipient idempotency).
    const team = courtReminderDedupKey({
      matterId: 'm_1',
      hearingDayKey: '2026-12-04',
      offsetDays: 3,
      recipientKey: 'team',
    });
    expect(team).not.toBe(key);
    // A moved hearing produces a NEW key — reminders legitimately re-arm.
    const moved = courtReminderDedupKey({
      matterId: 'm_1',
      hearingDayKey: '2027-01-15',
      offsetDays: 3,
      recipientKey: 'client:2348012345678',
    });
    expect(moved).not.toBe(key);
  });

  it('the legacy pre-Round-49 marker stays honoured (no double-send on upgrade)', () => {
    expect(legacyCourtReminderDedupKey('m_1', 3)).toBe('matter:m_1:milestone:3');
    const proactive = read('convex/proactive.ts');
    expect(proactive).toContain('legacyCourtReminderDedupKey(matterId, milestone.days)');
  });

  it('day keys and labels come from local dates (no UTC drift)', () => {
    expect(hearingDayKey('2026-12-04T09:00:00.000Z')).toBe('2026-12-04');
    expect(hearingDayKey(null)).toBe('');
    expect(hearingDateLabel('2026-12-04T00:00:00.000Z')).toMatch(/Friday, 4 December 2026/);
  });
});

describe('ROUND 49 — strict client-only recipient safeguards (pure)', () => {
  const matter = { _id: 'm1', title: 'Chinedu and Sons v. Metal Ltd', clientId: 'contact_1' };

  it('a represented client with a valid Nigerian WhatsApp number is a legal recipient', () => {
    const decision = resolveClientRecipient(matter, { _id: 'contact_1', name: 'Mr Chinedu', phone: '08012345678' });
    expect(decision.ok).toBe(true);
    if (decision.ok) {
      expect(decision.phone).toBe('2348012345678');
      expect(decision.name).toBe('Mr Chinedu');
      expect(decision.recipientKey).toBe('client:2348012345678');
    }
  });

  it('graceful missing/invalid phone and archived-contact handling', () => {
    expect(resolveClientRecipient(matter, null)).toEqual({ ok: false, reason: 'client_contact_not_found' });
    expect(resolveClientRecipient({ ...matter, clientId: null }, { _id: 'x', phone: '08012345678' }))
      .toEqual({ ok: false, reason: 'no_client_on_matter' });
    expect(resolveClientRecipient(matter, { _id: 'c', phone: '' })).toEqual({ ok: false, reason: 'client_has_no_phone' });
    expect(resolveClientRecipient(matter, { _id: 'c', phone: 'not-a-phone' })).toEqual({ ok: false, reason: 'client_phone_invalid' });
    expect(resolveClientRecipient(matter, { _id: 'c', phone: '08012345678', isArchived: true }))
      .toEqual({ ok: false, reason: 'client_contact_archived' });
  });

  it('the scheduler resolves clients ONLY from matter.clientId — never parties or opposing counsel', () => {
    const proactive = read('convex/proactive.ts');
    expect(proactive).toContain('by_custom_id');
    expect(proactive).toContain('resolveClientRecipient(matter as any, client)');
    expect(proactive).not.toMatch(/opposingCounsel.*(recipientPhone|tenantIds)/s);
    // The safeguard is documented at the resolution site.
    expect(proactive).toContain('never parties /');
  });
});

describe('ROUND 49 — client-safe & lawyer reminder templates (pure)', () => {
  const matter = {
    title: 'Chinedu and Sons v. Metal Ltd',
    suitNumber: 'LD/1589/2026',
    court: 'Lagos High Court',
    courtRoom: 'Court 4, Floor 1',
  };

  it('the client reminder is client-safe: matter facts + chambers, nothing internal', () => {
    const text = buildClientCourtReminderMessage({
      matter,
      clientName: 'Mr Chinedu',
      daysLabel: '3 days',
      dateLabel: 'Friday, 4 December 2026',
      firmName: 'Ubah & Co',
    });
    expect(text).toContain('COURT DATE REMINDER');
    expect(text).toContain('Dear Mr Chinedu');
    expect(text).toContain('Suit No. LD/1589/2026');
    expect(text).toContain('Lagos High Court, Court 4, Floor 1');
    expect(text).toContain('Friday, 4 December 2026');
    expect(text).toContain('— Ubah & Co');
    expect(text).not.toContain('⚖️'); // the internal lawyer marker never reaches clients
  });

  it('the lawyer reminder keeps the internal format (parity with pre-Round-49 sends)', () => {
    const text = buildLawyerCourtReminderMessage({ matter, daysLabel: '7 days', dateLabel: 'Friday, 4 December 2026' });
    expect(text).toContain('⚖️ COURT REMINDER: Chinedu and Sons v. Metal Ltd');
    expect(text).toContain(' at Lagos High Court (Court 4, Floor 1)');
    expect(text).toContain('This is an automated reminder from PracticePro.');
  });
});

describe('ROUND 49 — manual quick-send templates (client-safe, pure)', () => {
  const matter = {
    title: 'Chinedu and Sons v. Metal Ltd',
    suitNumber: 'LD/1589/2026',
    court: 'Lagos High Court',
    courtRoom: 'Court 4',
    presidingJudge: 'Hon. Justice Adeyemi',
    nextAdjournedDate: '2026-12-04',
  };

  it('clientWhatsAppNumber normalises 080… to E.164 digits (234…)', () => {
    expect(clientWhatsAppNumber({ phone: '08012345678' })).toBe('2348012345678');
    expect(clientWhatsAppNumber({ phone: '+234 801 234 5678' })).toBe('2348012345678');
    expect(clientWhatsAppNumber({ phone: '' })).toBeNull();
    expect(clientWhatsAppNumber({ phone: 'garbage' })).toBeNull();
    expect(clientWhatsAppNumber({})).toBeNull();
  });

  it('the upcoming court date reminder template carries title, suit number, court, judge and chambers', () => {
    const text = buildCourtDateReminderTemplate({ matter, clientName: 'Mr Chinedu', hearingDateIso: '2026-12-04', firmName: 'Ubah & Co' });
    expect(text).toContain('COURT DATE REMINDER');
    expect(text).toContain('Suit No. LD/1589/2026');
    expect(text).toContain('Lagos High Court, Court 4');
    expect(text).toContain('Presiding: Hon. Justice Adeyemi');
    expect(text).toContain('Friday, 4 December 2026');
    expect(text).toContain('— Ubah & Co');
  });

  it('the post-court / adjournment update template is stripped of internal notes', () => {
    const text = buildPostCourtUpdateTemplate({
      matter,
      clientName: 'Mr Chinedu',
      summary: clientSafeCourtSummary('The matter came up and was adjourned. Registry search to follow. <!--matter:m1:hearing:2026-12-04:offset:3:to:client:2348012345678-->'),
      firmName: 'Ubah & Co',
    });
    expect(text).toContain('UPDATE ON YOUR MATTER');
    expect(text).toContain('Next adjourned date: Friday, 4 December 2026');
    expect(text).toContain('The matter came up and was adjourned.');
    // The internal dedup marker never reaches the client.
    expect(text).not.toContain('<!--');
  });

  it('the filing / fee milestone template reads professionally', () => {
    const text = buildMilestoneUpdateTemplate({ matter, clientName: 'Mr Chinedu', milestone: 'Statement of Claim filed', detail: 'Filed at the Lagos Division registry.', firmName: 'Ubah & Co' });
    expect(text).toContain('MATTER UPDATE');
    expect(text).toContain('Milestone: Statement of Claim filed');
    expect(text).toContain('Filed at the Lagos Division registry.');
  });

  it('clientSafeCourtSummary strips jacket scaffolding, internal markers and bullet markers', () => {
    const jacket = [
      'Date: 04/12/2026',
      'Appearances:',
      '- Chigozie Ubah for the Claimant',
      '- Defendant absent / unrepresented',
      '',
      'Endorsement:',
      'The matter came up and was adjourned. Registry search to follow.',
      '',
      'Next Adjourned Date: 04/12/2026 — For Hearing',
      '<!--matter:m1:hearing:2026-12-04:offset:3:to:client:2348012345678-->',
    ].join('\n');
    const summary = clientSafeCourtSummary(jacket);
    expect(summary).toContain('The matter came up and was adjourned.');
    expect(summary).not.toContain('Appearances');
    expect(summary).not.toContain('Endorsement');
    expect(summary).not.toContain('Next Adjourned Date');
    expect(summary).not.toContain('<!--');
    expect(summary).not.toContain('- ');
  });
});

describe('ROUND 49 — scheduler & audit-trail wiring (source contracts)', () => {
  const proactive = read('convex/proactive.ts');
  const schema = read('convex/schema.ts');
  const sentry = read('convex/sentry.ts');
  const teamDiscussion = read('src/components/details/TeamDiscussionTab.tsx');
  const outbox = read('src/components/messaging/OutboxTab.tsx');
  const messageTypes = read('src/utils/messageTypes.ts');

  it('sendCourtReminders: 7/3/1 milestones, lawyer + client recipients, matter-linked event fallback', () => {
    expect(proactive).toContain('{ days: 7, label: "7 days" }');
    expect(proactive).toContain('{ days: 3, label: "3 days" }');
    expect(proactive).toContain('{ days: 1, label: "1 day" }');
    // Internal lawyer row keeps the tenantIds path (WhatsApp to assigned team).
    expect(proactive).toContain('tenantIds: assignedUsers');
    // Client row: embedded recipientPhone (the dispatcher's client path).
    expect(proactive).toContain('recipientPhone: clientDecision.phone');
    // Matter-linked COURT HEARING events are the fallback hearing source.
    expect(proactive).toContain('upcomingCourtEventByMatter');
    // Dedup honours content markers AND the stored dedupKey field.
    expect(proactive).toContain('msg.content?.includes(key) || msg.dedupKey === key');
  });

  it('every court reminder send writes a matter-linked automation_logs row', () => {
    expect(proactive).toMatch(/insert\("automation_logs"/);
    expect(proactive).toContain('matterId,');
    expect(proactive).toContain('matterTitle,');
    expect(proactive).toContain('messageType: "court_reminder"');
    expect(proactive).toContain('automationLogId: logId');
  });

  it('the schema carries the legal message types + matter linkage + by_matter index', () => {
    expect(schema).toContain('v.literal("court_reminder")');
    expect(schema).toContain('v.literal("court_update")');
    expect(schema).toContain('matterId: v.optional(v.string()),');
    expect(schema).toContain('matterTitle: v.optional(v.string()),');
    expect(schema).toContain('.index("by_matter", ["matterId"])');
  });

  it('logAutomation accepts the legal types and matter fields (manual sends log too)', () => {
    expect(sentry).toContain('v.literal("court_reminder"),');
    expect(sentry).toContain('v.literal("court_update"),');
    expect(sentry).toContain('matterId: v.optional(v.string()),');
    expect(sentry).toContain('matterTitle: v.optional(v.string()),');
  });

  it('the Endorsements composer carries the one-click client-only WhatsApp update', () => {
    expect(teamDiscussion).toContain('handleSendClientUpdate');
    expect(teamDiscussion).toContain('clientWhatsAppNumber(client || {})');
    expect(teamDiscussion).toContain('buildPostCourtUpdateTemplate');
    expect(teamDiscussion).toContain('messageType: \'court_update\'');
    expect(teamDiscussion).toContain('matterId,');
    expect(teamDiscussion).toContain("api.communications.sendWhatsApp");
    // The recipient safeguard is stated and enforced at the resolution site.
    expect(teamDiscussion).toContain('EXCLUSIVELY from the');
  });

  it('the Sent tab renders the matter chip + labels for the legal types', () => {
    expect(outbox).toContain('log.matterTitle && (');
    expect(outbox).toContain('Matter: {log.matterTitle}');
    expect(messageTypes).toContain("court_reminder: 'Court Date Reminder',");
    expect(messageTypes).toContain("court_update: 'Court Update',");
  });
});
