/**
 * NotificationManager — handles local notifications + smart delivery.
 *
 * ARCHITECTURE:
 *   True push notifications (FCM/APNs) require a server-side push service
 *   + Firebase Cloud Messaging setup. For now, we use @capacitor/local-notifications
 *   which can display notifications in the phone's notification shade.
 *
 *   When a new notification arrives via Convex real-time query, we:
 *     1. Show a local notification (visible in notification shade)
 *     2. Play a sound (if enabled)
 *     3. Trigger a DISTINCT haptic pattern for "new message" (not the
 *        same as form-submission success)
 *     4. Handle tap → navigate to the relevant page in the app
 *
 * NOTIFICATION TAP HANDLING:
 *   When the user taps a notification in the shade, the app opens and
 *   fires a 'localNotificationReceived' event (if app was foreground)
 *   or 'localNotificationActionPerformed' event (if app was backgrounded).
 *   Both are handled to navigate to the notification's target view.
 *
 * VIBRATION PATTERNS (distinct from typing/error haptics):
 *   - Notification arrival: Vibration pattern (long-short-long) via
 *     Android channel importance + a dedicated Haptics.notification call
 *   - Typing/UI taps: haptics.light() / haptics.medium() (short impact)
 *   - Errors: haptics.error() (single strong buzz)
 *   These are intentionally different so the user can distinguish
 *   "new notification" from "I tapped a button".
 */

import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Haptics, NotificationType } from '@capacitor/haptics';
import { haptics } from './haptics';

const SOUND_KEY = 'practicepro_notification_sound';
const PUSH_REGISTERED_KEY = 'practicepro_push_registered';

function isSoundEnabled(): boolean {
    try {
        const v = localStorage.getItem(SOUND_KEY);
        return v === null ? true : v === '1';
    } catch {
        return true;
    }
}

export function setSoundEnabled(enabled: boolean) {
    try { localStorage.setItem(SOUND_KEY, enabled ? '1' : '0'); } catch {}
}

/**
 * requestPermission — Asks the user for notification permission.
 * On Android 13+, this is required. On iOS, this shows the permission dialog.
 * Returns true if granted.
 */
export async function requestNotificationPermission(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    try {
        const result = await LocalNotifications.requestPermissions();
        return result.display === 'granted';
    } catch {
        return false;
    }
}

/**
 * isPushRegistered — Returns true if the user has granted notification
 * permission AND we've registered them for local notifications.
 */
export function isPushRegistered(): boolean {
    try {
        return localStorage.getItem(PUSH_REGISTERED_KEY) === '1';
    } catch {
        return false;
    }
}

/**
 * ensureNotificationChannels — Creates the Android notification channels
 * WITHOUT requesting permission first (channel creation is always
 * allowed; only DISPLAYING notifications needs permission on Android 13+).
 *
 * This must run before FCM registration: background FCM pushes target the
 * channel ids the server derives (practicepro-messages / -reminders /
 * -tasks / -signups / -watchdog / -general), and Android 8+ SILENTLY
 * DROPS any notification posted to a channel that doesn't exist yet.
 *
 * Idempotent: re-creating an existing channel is a no-op FOR SOUND AND
 * IMPORTANCE (both freeze on first creation — the user's choices win);
 * the NAME and DESCRIPTION below ARE refreshed on re-create, so renaming
 * a category here updates the phone's settings screen on next boot.
 *
 * OWNER REQUEST (2026-12-11): per-category sound selection. The four
 * user-facing categories are Messages / Court & Diary Reminders / Tasks
 * & Obligations / General Alerts — each its own channel so the user can
 * give each a different sound in Android's per-channel settings
 * (Settings → Notification Sounds deep-links there; see
 * src/plugins/notificationChannels.ts).
 */
export async function ensureNotificationChannels(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
        // ── UNIFIED PASS (2026-12-15): the four semantic categories, each
        // importance 4 (HIGH) so Android allows custom sounds + heads-up.
        // These carry all new traffic; the legacy practicepro-* channels
        // below keep existing (idempotent creation) so in-flight pushes
        // from before the cutover still land instead of being dropped.
        await LocalNotifications.createChannel({
            id: 'team_messages',
            name: 'Team Messages',
            description: 'Team DMs and internal mentions',
            importance: 4, // HIGH — sound + heads-up + vibration
            visibility: 1, // PUBLIC
            sound: isSoundEnabled() ? 'notification.wav' : undefined,
            vibration: true,
        });

        await LocalNotifications.createChannel({
            id: 'client_resident',
            name: 'Clients & Residents',
            description: "Clients' and residents' portal messages and SentryPass requests",
            importance: 4, // HIGH — sound + heads-up + vibration
            visibility: 1,
            sound: isSoundEnabled() ? 'notification.wav' : undefined,
            vibration: true,
        });

        await LocalNotifications.createChannel({
            id: 'matters_deadlines',
            name: 'Matters & Deadlines',
            description: 'Court hearings, deadlines and tasks',
            importance: 4, // HIGH — sound + heads-up + vibration
            visibility: 1,
            sound: isSoundEnabled() ? 'notification.wav' : undefined,
            vibration: true,
        });

        await LocalNotifications.createChannel({
            id: 'system_general',
            name: 'General & System Alerts',
            description: 'General and system alerts',
            importance: 4, // HIGH — Android only allows custom sounds on HIGH-importance channels
            visibility: 1,
            sound: isSoundEnabled() ? 'notification.wav' : undefined,
            vibration: true,
        });

        // ── LEGACY CHANNELS (pre-2026-12-15 routing) — kept alive so any
        // push dispatched before the cutover still posts instead of being
        // silently dropped by Android 8+. No new traffic routes here.
        await LocalNotifications.createChannel({
            id: 'practicepro-messages',
            name: 'Messages (legacy)',
            description: 'New messages from clients, residents, and team members',
            importance: 5, // MAX — sound + heads-up + vibration
            visibility: 1, // PUBLIC
            sound: isSoundEnabled() ? 'notification.wav' : undefined,
            vibration: true,
        });

        // 2026-12-11: court dates and diary/event reminders get their own
        // channel — a hearing deserves a different sound from a chore.
        await LocalNotifications.createChannel({
            id: 'practicepro-reminders',
            name: 'Court & Diary Reminders',
            description: 'Court dates, hearings, and calendar/diary event reminders',
            importance: 4, // HIGH — sound + heads-up + vibration
            visibility: 1,
            sound: isSoundEnabled() ? 'notification.wav' : undefined,
            vibration: true,
        });

        await LocalNotifications.createChannel({
            id: 'practicepro-tasks',
            name: 'Tasks & Obligations',
            description: 'Task assignments, deadline reminders, and overdue alerts',
            importance: 4, // HIGH — sound + heads-up + vibration
            visibility: 1,
            sound: isSoundEnabled() ? 'notification.wav' : undefined,
            vibration: true,
        });

        // Round 2 (2026-09-14): the founder's growth watchlist — new
        // registrations, new organizations, sales leads, subscriptions.
        // Its own channel so it can be tuned separately from messages
        // ("carefully categorized", per the founder's requirement).
        await LocalNotifications.createChannel({
            id: 'practicepro-signups',
            name: 'Signups & Growth',
            description: 'New registrations, organizations, leads, and subscription events',
            importance: 4, // HIGH — sound + heads-up + vibration
            visibility: 1,
            sound: isSoundEnabled() ? 'notification.wav' : undefined,
            vibration: true,
        });

        await LocalNotifications.createChannel({
            id: 'practicepro-general',
            name: 'General Alerts',
            description: 'Other PracticePro notifications',
            importance: 3, // DEFAULT — sound, no heads-up
            visibility: 1,
            sound: isSoundEnabled() ? 'notification.wav' : undefined,
            vibration: true,
        });
    } catch (err) {
        console.warn('[NotificationManager] Channel creation failed:', err);
    }
}

/**
 * registerForNotifications — Should be called on app launch (in App.tsx).
 * Requests permission, creates notification channels (Android), sets up
 * tap handlers, and marks the user as "push registered".
 *
 * NOTIFICATION CHANNELS (Android):
 *   We create THREE channels so users can customize vibration/sound per
 *   category in their phone's notification settings:
 *   1. 'practicepro-messages' — new messages (highest priority, sound+vibrate)
 *   2. 'practicepro-tasks' — task assignments (high priority, sound+vibrate)
 *   3. 'practicepro-general' — other notifications (default priority)
 */
export async function registerForNotifications(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;

    // Channels FIRST — see ensureNotificationChannels().
    await ensureNotificationChannels();

    const granted = await requestNotificationPermission();
    if (!granted) return false;

    try {
        // Set up tap handlers — when user taps a notification in the shade,
        // the app opens and we navigate to the target view.
        await LocalNotifications.addListener(
            'localNotificationActionPerformed',
            (action) => {
                const notification: any = action.notification;
                const extra = notification.extra || notification.data;
                if (extra && extra.view) {
                    // Navigate to the target view
                    // We use a custom event so App.tsx can pick it up
                    // and call navigateTo()
                    window.dispatchEvent(new CustomEvent('practicepro-notification-tap', {
                        detail: {
                            view: extra.view,
                            id: extra.id || null,
                            context: extra.context || {},
                        },
                    }));
                }
                // App-update notifications carry an APK URL — open the
                // download directly when tapped (mirrors the FCM tap flow
                // in usePushNotifications).
                if (extra && extra.type === 'app_update' && extra.apkUrl) {
                    import('@capacitor/browser').then(({ Browser }) => {
                        Browser.open({ url: extra.apkUrl });
                    }).catch(() => {
                        window.open(extra.apkUrl, '_blank');
                    });
                }
            }
        );

        // Also handle when a notification is received while app is in
        // foreground — we need to explicitly show it (Android hides
        // foreground local notifications by default).
        await LocalNotifications.addListener(
            'localNotificationReceived',
            (notification) => {
                // The notification was already scheduled. On Android, if the
                // app is in the foreground, the notification shade doesn't
                // show it. We trigger a distinct haptic so the user knows
                // something arrived even if they're looking at the app.
                try {
                    Haptics.notification({ type: NotificationType.Warning });
                } catch {
                    haptics.medium();
                }
            }
        );

        localStorage.setItem(PUSH_REGISTERED_KEY, '1');
        return true;
    } catch (err) {
        console.warn('[NotificationManager] Registration failed:', err);
        return false;
    }
}

/**
 * Determine which notification channel to use based on the notification type.
 * Mirrors channelForType() in convex/pushNotificationsNode.ts and
 * channelForType() in PracticeProMessagingService.java — keep in sync.
 * (2026-09-14: chat_message / portal_* types added; task_assignment moved to
 * the TASKS channel where it belongs — it was previously miscategorized onto
 * the messages channel. Round 2: growth events (signups/leads/subscriptions)
 * and support-thread feedback_* types added. 2026-12-11: court/diary
 * reminder types moved to their own practicepro-reminders channel.)
 */
export function getChannelForType(type?: string): string {
    // ── UNIFIED PASS (2026-12-15): the four semantic categories. Kept in
    // sync with channelForType() in convex/pushNotificationsNode.ts and
    // channelForType() in PracticeProMessagingService.java + the
    // ANDROID_SOUND_CATEGORIES card in NotificationSettings.tsx
    // (tests/unit/notificationChannelsParity.test.ts pins the parity).
    // Team DMs & internal mentions.
    if (
        type === 'chat_message' || type === 'message' || type === 'team_mention' ||
        type === 'internal_mention' || type === 'automation_digest'
    ) return 'team_messages';
    // Clients' & residents' portal messages + SentryPass requests +
    // resident-facing maintenance lifecycle.
    if (
        type === 'portal_reply' || type === 'portal_message' || type === 'portal_new_message' ||
        type === 'incoming_message' || type === 'portal_maintenance_ticket' ||
        type === 'portal_service_request' || type === 'maintenance_status' ||
        type === 'sentry_pass_request' || type === 'visitor_arrival' || type === 'security'
    ) return 'client_resident';
    // Court hearings, deadlines & tasks.
    if (
        type === 'court_reminder' || type === 'event_reminder' ||
        type === 'calendar_reminder' || type === 'court_date' ||
        type === 'diary_reminder' || type === 'task' || type === 'task_assignment' ||
        type === 'deadline' || type === 'overdue'
    ) return 'matters_deadlines';
    // Aloa X watchdog + founder security alerts (2026-11-19) — stays its own
    // founder-console channel, importance MAX, above the four user categories.
    if (
        type === 'alox_alert' || type === 'alox_resolved' || type === 'alox_test' ||
        type === 'founder_login' || type === 'founder_login_failed' ||
        type === 'founder_login_locked'
    ) return 'practicepro-watchdog';
    // Growth events (founder watchlist) — founder-console channel.
    if (
        type === 'new_signup' || type === 'signup' || type === 'new_org' ||
        type === 'new_firm' || type === 'sales_lead' || type === 'addon_request' ||
        type === 'subscription' || type === 'subscription_payment' ||
        type === 'trial_started'
    ) return 'practicepro-signups';
    // Everything else — general & system alerts.
    return 'system_general';
}

// ─── Smart grouping (2026-09-14) ─────────────────────────────────────────────
// DETERMINISTIC per-conversation notification ids: the Header's Convex watcher
// and the FCM foreground listener both call showLocalNotification for the SAME
// incoming message (in-app row + push payload, ~1s apart). With Date.now()
// ids those stacked as TWO tray rows for one message. With a stable
// per-conversation id the second schedule() REPLACES the first — one row per
// conversation, newest preview text — the local-notification equivalent of
// FCM's android.notification.tag (WhatsApp-style collapse).

/** Extract the conversation/thread identity from either payload shape:
 *  push data ({conversationId, ...}) or in-app link ({id, context: {...}}). */
function conversationKeyOf(extra?: Record<string, any>): string | null {
    if (!extra) return null;
    const direct = extra.conversationId ?? extra.id;
    if (typeof direct === 'string' && direct) return direct;
    const ctx = extra.context ?? extra.link;
    const nested = ctx?.activeConversationId ?? ctx?.selectedInboxId ?? ctx?.conversationId;
    if (typeof nested === 'string' && nested) return nested;
    return null;
}

/** djb2 hash → positive 31-bit int (Capacitor notification ids are Int32).
 *  Falls back to 1 (never 0 — some plugins treat 0 as "auto"). */
function stableNotificationId(key: string): number {
    let h = 5381;
    for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) & 0x7fffffff;
    return h || 1;
}

/**
 * showLocalNotification — Displays a local notification in the phone's
 * notification shade. Works even when the app is backgrounded (as long
 * as the app was opened at least once).
 *
 * The notification includes:
 *   - Title + body text
 *   - The correct channel (messages/tasks/general) for distinct vibration
 *   - Extra data (view, id, context) so tapping opens the right page
 *   - Sound (if enabled in settings)
 *
 * HAPTIC PATTERN:
 *   Uses NotificationType.Warning (a medium-long buzz pattern) for
 *   notifications — DISTINCT from:
 *   - haptics.light() (tiny tap for UI interactions)
 *   - haptics.success() (two rising taps for form submission)
 *   - haptics.error() (single strong buzz for errors)
 *   The user can feel the difference between "new message" and "I tapped
 *   a button" without looking at the screen.
 */
export async function showLocalNotification(opts: {
    title: string;
    body: string;
    id?: number;
    type?: string;
    /** Explicit channel override — used by the Settings → Notification
     *  Sounds previews, which must land on the EXACT channel the user is
     *  previewing (not whatever getChannelForType would derive). */
    channelId?: string;
    extraData?: Record<string, any>;
}): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;

    try {
        const channelId = opts.channelId || getChannelForType(opts.type);
        // Smart grouping: stable id per conversation so re-displays REPLACE the
        // tray row instead of stacking (see block comment above). Non-conversation
        // notifications keep unique Date.now() ids.
        const convKey = conversationKeyOf(opts.extraData);
        const id = opts.id ?? (convKey ? stableNotificationId(`pp|${channelId}|${convKey}`) : Date.now());

        await LocalNotifications.schedule({
            notifications: [
                {
                    id,
                    title: opts.title,
                    body: opts.body,
                    channelId,
                    sound: isSoundEnabled() ? 'notification.wav' : undefined,
                    smallIcon: 'ic_notification',
                    largeIcon: 'ic_launcher',
                    // Store the navigation target so the tap handler
                    // can open the right page when the user taps the
                    // notification in the shade.
                    extra: opts.extraData || {},
                } as any,
            ],
        });

        // Trigger a DISTINCT haptic pattern for notifications.
        // NotificationType.Warning gives a medium-long vibration pattern
        // that feels different from the short taps used for UI interactions.
        try {
            await Haptics.notification({ type: NotificationType.Warning });
        } catch {
            haptics.medium();
        }
    } catch (err) {
        console.warn('[NotificationManager] showLocalNotification failed:', err);
    }
}

/**
 * cancelAllNotifications — Clears all pending/delivered notifications.
 * Useful when the user marks all as read.
 */
export async function cancelAllNotifications(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
        const pending = await LocalNotifications.getPending();
        if (pending.notifications.length > 0) {
            await LocalNotifications.cancel({
                notifications: pending.notifications.map(n => ({ id: n.id })),
            });
        }
        await LocalNotifications.removeAllDeliveredNotifications();
    } catch {}
}

/**
 * removeAllListeners — Clean up notification listeners on unmount.
 * Should be called when the app is closing.
 */
export async function removeAllNotificationListeners(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
        await LocalNotifications.removeAllListeners();
    } catch {}
}

export const notificationManager = {
    requestPermission: requestNotificationPermission,
    register: registerForNotifications,
    ensureChannels: ensureNotificationChannels,
    show: showLocalNotification,
    cancelAll: cancelAllNotifications,
    removeAllListeners: removeAllNotificationListeners,
    isPushRegistered,
    isSoundEnabled,
    setSoundEnabled,
};

export default notificationManager;
