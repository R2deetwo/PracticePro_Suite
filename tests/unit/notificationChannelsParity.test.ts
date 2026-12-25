/**
 * NOTIFICATION CHANNELS PARITY (owner request 2026-12-11 — per-category
 * notification sounds + the PracticePro small icon).
 *
 * The channel mapping is deliberately mirrored across FOUR sites ("kept in
 * sync" comments in each):
 *   1. convex/pushNotificationsNode.ts  channelForType   (server dispatch)
 *   2. src/utils/notifications.ts       getChannelForType (local scheduler)
 *   3. PracticeProMessagingService.java channelForType   (native fallback for
 *      legacy notification payloads + the cold-start channel safety net)
 *   4. NotificationSettings.tsx         ANDROID_SOUND_CATEGORIES (the card)
 *
 * A mapping that drifts between those sites is invisible at build time and
 * breaks ONLY at runtime: a sound picked for "Court & Diary Reminders"
 * would silently play for the wrong category. These tests pin the parity
 * (source contracts for the native/settings files, real function calls for
 * the TS mappings) plus the small-icon contract that replaced the bell.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getChannelForType } from '../../src/utils/notifications';
import { channelForType } from '../../convex/pushNotificationsNode';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

const JAVA_SERVICE = 'android/app/src/main/java/com/practicepro/app/push/PracticeProMessagingService.java';
const SETTINGS = 'src/components/settings/NotificationSettings.tsx';

/** The four user-facing categories the owner named for the Unified Pass
 * (2026-12-15): Team Messages / Clients & Residents / Matters & Deadlines /
 * General & System Alerts. */
const CATEGORY_CHANNELS = [
  'team_messages',
  'client_resident',
  'matters_deadlines',
  'system_general',
];

const REMINDER_TYPES = ['court_reminder', 'event_reminder', 'calendar_reminder', 'court_date', 'diary_reminder'];

// UNIFIED PASS: portal/resident traffic (messages + SentryPass +
// maintenance lifecycle) now rides the Clients & Residents channel.
const CLIENT_RESIDENT_TYPES = [
  'portal_reply', 'portal_message', 'portal_new_message', 'incoming_message',
  'portal_maintenance_ticket', 'portal_service_request', 'maintenance_status',
  'sentry_pass_request', 'visitor_arrival', 'security',
];

describe('getChannelForType — client routing (real function calls)', () => {
  it('routes court dates, diary reminders, deadlines and tasks to the matters channel', () => {
    for (const type of [...REMINDER_TYPES, 'task', 'task_assignment', 'deadline', 'overdue']) {
      expect(getChannelForType(type)).toBe('matters_deadlines');
    }
  });

  it('routes team DMs and internal mentions to the team channel', () => {
    for (const type of ['chat_message', 'message', 'team_mention', 'internal_mention', 'automation_digest']) {
      expect(getChannelForType(type)).toBe('team_messages');
    }
  });

  it("routes clients' & residents' portal traffic + SentryPass to the client_resident channel", () => {
    for (const type of CLIENT_RESIDENT_TYPES) {
      expect(getChannelForType(type)).toBe('client_resident');
    }
  });

  it('unknown types fall to system_general', () => {
    expect(getChannelForType(undefined)).toBe('system_general');
    expect(getChannelForType('app_update')).toBe('system_general');
    expect(getChannelForType('feedback_reply')).toBe('system_general');
  });
});

describe('channelForType — server routing parity (real function calls)', () => {
  it('routes the same types to the same channels as the client mapping', () => {
    const allTypes = [
      ...REMINDER_TYPES, 'task', 'task_assignment', 'deadline', 'overdue',
      'chat_message', 'message', 'team_mention', 'internal_mention', 'automation_digest',
      ...CLIENT_RESIDENT_TYPES, 'app_update', 'feedback_new',
    ];
    for (const type of allTypes) {
      expect(channelForType(type)).toBe(getChannelForType(type));
    }
    // The founder-console channels keep their own lanes.
    expect(channelForType('alox_alert')).toBe('practicepro-watchdog');
    expect(channelForType('new_signup')).toBe('practicepro-signups');
  });
});

describe('native parity — PracticeProMessagingService.java (source contract)', () => {
  const java = read(JAVA_SERVICE);

  it('declares every user-facing channel constant the TS sites know', () => {
    expect(java).toContain('CHANNEL_TEAM = "team_messages"');
    expect(java).toContain('CHANNEL_CLIENT_RESIDENT = "client_resident"');
    expect(java).toContain('CHANNEL_MATTERS = "matters_deadlines"');
    expect(java).toContain('FALLBACK_CHANNEL = CHANNEL_SYSTEM');
    // Legacy constants remain for pre-cutover payloads + founder channels.
    expect(java).toContain('CHANNEL_MESSAGES = "practicepro-messages"');
    expect(java).toContain('CHANNEL_WATCHDOG = "practicepro-watchdog"');
  });

  it('routes every category type to its channel in the native mapping', () => {
    for (const type of [...REMINDER_TYPES, ...CLIENT_RESIDENT_TYPES, 'task', 'overdue']) {
      expect(java).toContain(`case "${type}"`);
    }
    // the reminder + task cases sit in the same switch arm as CHANNEL_MATTERS
    const arm = java.match(/case "court_reminder"[\s\S]*?return CHANNEL_MATTERS;/);
    expect(arm).toBeTruthy();
    const portalArm = java.match(/case "portal_reply"[\s\S]*?return CHANNEL_CLIENT_RESIDENT;/);
    expect(portalArm).toBeTruthy();
  });

  it('friendlyChannelName carries the owner-facing category labels', () => {
    expect(java).toContain('return "Team Messages";');
    expect(java).toContain('return "Clients & Residents";');
    expect(java).toContain('return "Matters & Deadlines";');
    expect(java).toContain('return "General & System Alerts";');
  });

  it('the cold-start safety net treats all four categories as HIGH importance', () => {
    expect(java).toMatch(/CHANNEL_TEAM\.equals\(channelId\) \|\| CHANNEL_CLIENT_RESIDENT\.equals\(channelId\)[\s\S]{0,220}IMPORTANCE_HIGH/);
  });

  it('NO setNumber call in the native builders (the header-crowding fix)', () => {
    expect(java).not.toContain('.setNumber(');
    const receiver = read('android/app/src/main/java/com/practicepro/app/push/PushReplyReceiver.java');
    expect(receiver).not.toContain('.setNumber(');
  });

  it('non-conversation rows use BigTextStyle, not a fake messaging conversation', () => {
    expect(java).toContain('BigTextStyle().bigText(body)');
    // MessagingStyle is reserved for the team messages channel (and its
    // legacy twin) WITH a conversation id
    expect(java).toMatch(/isConversation = \(CHANNEL_TEAM\.equals\(channel\) \|\| CHANNEL_MESSAGES\.equals\(channel\)\) && conversationId != null/);
  });

  it('reads the server __ts dispatch timestamp for the header slot', () => {
    expect(java).toContain('KEY_TS = "__ts"');
  });
});

describe('server payload parity — pushNotificationsNode.ts (source contract)', () => {
  it('stamps __ts on every data-only payload', () => {
    expect(read('convex/pushNotificationsNode.ts')).toContain('__ts: String(Date.now())');
  });
});

describe('settings parity — NotificationSettings.tsx (source contract)', () => {
  const settings = read(SETTINGS);

  it('the Notification Sounds card lists exactly the four user-facing channels', () => {
    for (const id of CATEGORY_CHANNELS) {
      expect(settings).toContain(`id: '${id}'`);
    }
  });

  it('every card row deep-links to native channel settings, can preview, and can apply a bundled chime', () => {
    expect(settings).toContain('openChannelSettings(cat.id)');
    expect(settings).toContain('postSoundPreview(');
    expect(settings).toContain('setChannelSound(cat.id, sound)');
    expect(settings).toContain('BUNDLED_ALERT_CHIMES');
  });

  it('the card is gated to Android builds only', () => {
    expect(settings).toContain('isAndroidNative() && <AndroidSoundChannelsCard />');
  });
});

describe('the native bridge — NotificationChannelsPlugin (source contract)', () => {
  const plugin = read('android/app/src/main/java/com/practicepro/app/plugins/NotificationChannelsPlugin.java');

  it('exists and deep-links the REAL Android channel settings screen', () => {
    expect(plugin).toContain('ACTION_CHANNEL_NOTIFICATION_SETTINGS');
    expect(plugin).toContain('EXTRA_CHANNEL_ID');
    expect(plugin).toContain('EXTRA_APP_PACKAGE');
  });

  it('previews post on the REAL channel with the PracticePro small icon', () => {
    expect(plugin).toContain('postTestNotification');
    expect(plugin).toContain('"ic_notification"');
  });

  it('UNIFIED PASS: bundled chimes apply through delete + recreate (setChannelSound)', () => {
    expect(plugin).toContain('setChannelSound');
    expect(plugin).toContain('deleteNotificationChannel');
    expect(plugin).toContain('USAGE_NOTIFICATION');
    // The bundled chimes ship in res/raw.
    const rawDir = 'android/app/src/main/res/raw';
    for (const chime of ['notification.wav', 'chime_soft.wav', 'chime_alert.wav', 'chime_urgent.wav']) {
      expect(existsSync(resolve(root, rawDir, chime))).toBe(true);
    }
    const bridge = read('src/plugins/notificationChannels.ts');
    expect(bridge).toContain('export async function setChannelSound');
    expect(bridge).toContain('BUNDLED_ALERT_CHIMES');
  });

  it('guarantees the channel exists before deep-linking to it', () => {
    expect(plugin).toContain('PracticeProMessagingService.ensureChannel');
  });

  it('is registered in MainActivity (otherwise the JS bridge resolves nothing)', () => {
    const main = read('android/app/src/main/java/com/practicepro/app/MainActivity.java');
    expect(main).toContain('registerPlugin(NotificationChannelsPlugin.class)');
  });
});

describe('the small icon — the bell is gone, the PracticePro mark is in (source contract)', () => {
  const ICON = 'android/app/src/main/res/drawable/ic_notification.xml';
  const ALIAS = 'android/app/src/main/res/drawable/ic_stat_practicepro.xml';

  it('ic_notification is the alpha-only Top Block P (evenOdd carving, brand depth)', () => {
    const icon = read(ICON);
    expect(icon).toContain('fillType="evenOdd"');
    expect(icon).toContain('fillAlpha="0.8"');
    expect(icon).toContain('fillAlpha="0.6"');
    // the carved P: block contour → P contour → counter contour, one path
    expect(icon).toMatch(/M5\.25,12\.75[\s\S]*M7\.5,4\.5[\s\S]*M9\.75,6/);
  });

  it('the old bell glyph is GONE (no clapper, no bell-body path)', () => {
    const icon = read(ICON);
    expect(icon).not.toContain('Bell body');
    expect(icon).not.toContain('Bell clapper');
    expect(icon).not.toContain('M12,2C10.9,2');
  });

  it('ic_stat_practicepro exists as an identical alias for the classic stat name', () => {
    expect(read(ALIAS)).toBe(read(ICON));
  });

  it('the FCM default icon meta-data still points at the drawable', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).toContain('com.google.firebase.messaging.default_notification_icon');
    expect(manifest).toContain('@drawable/ic_notification');
  });

  it('every notification path still references ic_notification (native + plugin + JS)', () => {
    expect(read(JAVA_SERVICE)).toContain('"ic_notification"');
    expect(read('android/app/src/main/java/com/practicepro/app/push/PushReplyReceiver.java')).toContain('"ic_notification"');
    expect(read('src/utils/notifications.ts')).toContain("smallIcon: 'ic_notification'");
    expect(read('convex/pushNotificationsNode.ts')).toContain('icon: "ic_notification"');
  });
});
