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
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getChannelForType } from '../../src/utils/notifications';
import { channelForType } from '../../convex/pushNotificationsNode';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

const JAVA_SERVICE = 'android/app/src/main/java/com/practicepro/app/push/PracticeProMessagingService.java';
const SETTINGS = 'src/components/settings/NotificationSettings.tsx';

/** The four user-facing categories the owner named for sound selection. */
const CATEGORY_CHANNELS = [
  'practicepro-messages',
  'practicepro-reminders',
  'practicepro-tasks',
  'practicepro-general',
];

const REMINDER_TYPES = ['court_reminder', 'event_reminder', 'calendar_reminder', 'court_date', 'diary_reminder'];

describe('getChannelForType — client routing (real function calls)', () => {
  it('routes court dates and diary/event reminders to the reminders channel', () => {
    for (const type of REMINDER_TYPES) {
      expect(getChannelForType(type)).toBe('practicepro-reminders');
    }
  });

  it('keeps deadlines and tasks on the tasks channel (reminders did not swallow them)', () => {
    for (const type of ['task', 'task_assignment', 'deadline', 'overdue']) {
      expect(getChannelForType(type)).toBe('practicepro-tasks');
    }
  });

  it('keeps chat and digest types on the messages channel', () => {
    for (const type of ['chat_message', 'message', 'portal_new_message', 'automation_digest']) {
      expect(getChannelForType(type)).toBe('practicepro-messages');
    }
  });

  it('unknown types fall to general', () => {
    expect(getChannelForType(undefined)).toBe('practicepro-general');
    expect(getChannelForType('app_update')).toBe('practicepro-general');
  });
});

describe('channelForType — server routing parity (real function calls)', () => {
  it('routes the same reminder types to the same channel', () => {
    for (const type of REMINDER_TYPES) {
      expect(channelForType(type)).toBe('practicepro-reminders');
      expect(channelForType(type)).toBe(getChannelForType(type));
    }
  });
});

describe('native parity — PracticeProMessagingService.java (source contract)', () => {
  const java = read(JAVA_SERVICE);

  it('declares every user-facing channel constant the TS sites know', () => {
    expect(java).toContain('CHANNEL_MESSAGES = "practicepro-messages"');
    expect(java).toContain('CHANNEL_REMINDERS = "practicepro-reminders"');
    expect(java).toContain('CHANNEL_TASKS = "practicepro-tasks"');
    expect(java).toContain('FALLBACK_CHANNEL = "practicepro-general"');
  });

  it('routes every reminder type to the reminders channel in its native mapping', () => {
    for (const type of REMINDER_TYPES) {
      expect(java).toContain(`case "${type}"`);
    }
    // the reminder cases sit in the same switch arm as CHANNEL_REMINDERS
    const arm = java.match(/case "court_reminder"[\s\S]*?return CHANNEL_REMINDERS;/);
    expect(arm).toBeTruthy();
  });

  it('friendlyChannelName carries the owner-facing category labels', () => {
    expect(java).toContain('return "Messages";');
    expect(java).toContain('return "Court & Diary Reminders";');
    expect(java).toContain('return "Tasks & Obligations";');
    expect(java).toContain('return "General Alerts";');
  });

  it('the cold-start safety net treats reminders as HIGH importance', () => {
    expect(java).toMatch(/CHANNEL_REMINDERS\.equals\(channelId\)[\s\S]{0,220}IMPORTANCE_HIGH/);
  });

  it('NO setNumber call in the native builders (the header-crowding fix)', () => {
    expect(java).not.toContain('.setNumber(');
    const receiver = read('android/app/src/main/java/com/practicepro/app/push/PushReplyReceiver.java');
    expect(receiver).not.toContain('.setNumber(');
  });

  it('non-conversation rows use BigTextStyle, not a fake messaging conversation', () => {
    expect(java).toContain('BigTextStyle().bigText(body)');
    // MessagingStyle is reserved for the messages channel WITH a conversation id
    expect(java).toMatch(/isConversation = CHANNEL_MESSAGES\.equals\(channel\) && conversationId != null/);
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

  it('every card row deep-links to native channel settings and can preview', () => {
    expect(settings).toContain('openChannelSettings(cat.id)');
    expect(settings).toContain('postSoundPreview(');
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
