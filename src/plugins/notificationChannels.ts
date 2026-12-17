/**
 * notificationChannels.ts — JS bridge to the native NotificationChannels
 * plugin (android/.../plugins/NotificationChannelsPlugin.java).
 *
 * WHY THIS EXISTS (owner request 2026-12-11): per-category notification
 * sounds on Android. Android 8+ owns sounds NATIVELY — the sound is a
 * property of the notification CHANNEL, and the only blessed way for the
 * user to change it is the system's per-channel settings screen. So the
 * app ships one channel per category and this bridge:
 *
 *   - openChannelSettings(channelId): deep-links straight into that
 *     channel's Android settings screen
 *     (Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS) where the user
 *     picks any sound on the device.
 *   - postSoundPreview(channelId): posts a REAL notification on that
 *     channel so the user hears exactly what they chose.
 *   - listAndroidChannels(): the live channel rows (id/name/importance/
 *     hasSound) for status display.
 *
 * Loading follows the useContentProtection pattern: the plugin is
 * registered NATIVELY (MainActivity.registerPlugin), so we grab it off
 * the global Capacitor object instead of importing @capacitor/core here —
 * keeps this module importable from any context and no-ops cleanly on
 * web (every function returns null/false instead of throwing).
 */

export interface AndroidChannelInfo {
    id: string;
    name: string;
    /** Android IMPORTANCE_* constant (0 none … 5 max). */
    importance: number;
    /** true when the channel currently has a sound attached. */
    hasSound: boolean;
}

export interface ChannelSettingsResult {
    /** 'channel' = the per-channel screen opened; 'app' = fell back to the
     *  app notification screen (Android < 8.0 has no channels). */
    opened: 'channel' | 'app';
    channelId?: string;
}

let nativePlugin: any = null;
let pluginLoadTried = false;

function loadNativePlugin(): any {
    if (pluginLoadTried) return nativePlugin;
    pluginLoadTried = true;
    try {
        if (typeof window !== 'undefined' && (window as any).Capacitor) {
            const Capacitor = (window as any).Capacitor;
            if (Capacitor.registerPlugin) {
                nativePlugin = Capacitor.registerPlugin('NotificationChannels');
            } else if (Capacitor.Plugins && Capacitor.Plugins.NotificationChannels) {
                nativePlugin = Capacitor.Plugins.NotificationChannels;
            }
        }
    } catch {
        nativePlugin = null;
    }
    return nativePlugin;
}

/** True only on the Android native build (the plugin ships in the APK). */
export function isAndroidNative(): boolean {
    try {
        return typeof window !== 'undefined'
            && !!(window as any).Capacitor
            && !!(window as any).Capacitor.getPlatform
            && (window as any).Capacitor.getPlatform() === 'android';
    } catch {
        return false;
    }
}

/** Open Android's native per-channel notification settings for one
 *  PracticePro category. Returns null on web/iOS (caller decides what to
 *  show — the Settings card is Android-only anyway). */
export async function openChannelSettings(channelId: string): Promise<ChannelSettingsResult | null> {
    const plugin = loadNativePlugin();
    if (!plugin || !isAndroidNative()) return null;
    try {
        const res = await plugin.openChannelSettings({ channelId });
        return (res as ChannelSettingsResult) || null;
    } catch (err) {
        console.warn('[NotificationChannels] openChannelSettings failed:', err);
        return null;
    }
}

/** Live channel rows from the device (empty array on web/iOS). */
export async function listAndroidChannels(): Promise<AndroidChannelInfo[]> {
    const plugin = loadNativePlugin();
    if (!plugin || !isAndroidNative()) return [];
    try {
        const res = await plugin.listChannels();
        const channels = res?.channels;
        return Array.isArray(channels) ? channels as AndroidChannelInfo[] : [];
    } catch (err) {
        console.warn('[NotificationChannels] listChannels failed:', err);
        return [];
    }
}

/** Post a real preview notification on the channel — the user hears the
 *  exact sound (and sees the exact row style) that category will use.
 *  Returns false when it could not post (no permission / web). */
export async function postSoundPreview(
    channelId: string,
    title?: string,
    body?: string
): Promise<boolean> {
    const plugin = loadNativePlugin();
    if (!plugin || !isAndroidNative()) return false;
    try {
        const res = await plugin.postTestNotification({ channelId, title, body });
        return !!(res && res.posted);
    } catch (err) {
        console.warn('[NotificationChannels] postTestNotification failed:', err);
        return false;
    }
}

/** UNIFIED PASS (2026-12-15): apply one of the BUNDLED alert chimes
 * (res/raw: notification | chime_soft | chime_alert | chime_urgent — no
 * file extension) to a category's channel. Android freezes a channel's
 * sound at first creation, so the native side deletes + recreates the
 * channel with the chosen sound (the user's other per-channel choices for
 * that one channel reset — the expected consequence of a new tone). For
 * ANY sound on the device, openChannelSettings remains the unrestricted
 * native picker path. Returns false on web/unsupported builds. */
export async function setChannelSound(channelId: string, sound: string): Promise<boolean> {
    const plugin = loadNativePlugin();
    if (!plugin || !isAndroidNative()) return false;
    try {
        const res = await plugin.setChannelSound({ channelId, sound });
        return !!(res && res.applied);
    } catch (err) {
        console.warn('[NotificationChannels] setChannelSound failed:', err);
        return false;
    }
}

/** The bundled alert chimes shippable as per-category tones (res/raw,
 *  extension-less names — exactly what setChannelSound expects). */
export const BUNDLED_ALERT_CHIMES: { name: string; label: string }[] = [
    { name: 'notification', label: 'Classic (default)' },
    { name: 'chime_soft', label: 'Soft Chime' },
    { name: 'chime_alert', label: 'Alert Chime' },
    { name: 'chime_urgent', label: 'Urgent Chime' },
];
