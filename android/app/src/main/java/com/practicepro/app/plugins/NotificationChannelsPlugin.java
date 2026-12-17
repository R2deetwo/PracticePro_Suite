package com.practicepro.app.plugins;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.practicepro.app.push.PracticeProMessagingService;
import java.util.List;

/**
 * NotificationChannelsPlugin — the Settings → Notification Sounds bridge
 * (2026-12-11 owner request: "let users pick/preview alert sounds per
 * category").
 *
 * Android 8+ owns per-category sounds NATIVELY through notification
 * channels: the sound is a property of the channel, chosen either by the
 * app at creation time or BY THE USER in the system's per-channel
 * settings screen. There is no blessed API to set a channel's sound
 * remotely after creation (it freezes on first creation; changing it
 * requires deleting + recreating the channel, which resets the user's
 * other choices). So the app does the Android-correct thing:
 *
 *   1. Ship one channel per category (messages / reminders / tasks /
 *      general — created at boot by ensureNotificationChannels()).
 *   2. Settings → Notification Sounds lists those categories and uses
 *      THIS plugin to jump straight into each channel's native settings
 *      screen (Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS) where the
 *      user picks any sound on the device.
 *   3. "Preview" posts a real notification on that channel (via
 *      postTestNotification here) so the user hears exactly what they
 *      chose.
 *
 * Every incoming notification already routes to its category's channel
 * (server __channel / channelForType — mirrors across
 * convex/pushNotificationsNode.ts, src/utils/notifications.ts and
 * PracticeProMessagingService.channelForType), so a sound picked here
 * plays for that category everywhere.
 */
@CapacitorPlugin(name = "NotificationChannels")
public class NotificationChannelsPlugin extends Plugin {

    private static final String TAG = "NotificationChannels";
    /** Stable tray tag for sound previews — the id mirrors the tag via
     *  stableId() so a re-preview REPLACES the previous row instead of
     *  stacking one per tap. */
    private static final String PREVIEW_TAG_PREFIX = "pp-sound-preview-";

    @PluginMethod
    public void openChannelSettings(PluginCall call) {
        String channelId = call.getString("channelId");
        if (channelId == null || channelId.isEmpty()) {
            call.reject("channelId is required");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                // Pre-8.0 there are no channels; fall back to the app's
                // general notification settings screen.
                Intent appSettings = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                appSettings.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
                appSettings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(appSettings);
                JSObject ret = new JSObject();
                ret.put("opened", "app");
                call.resolve(ret);
                return;
            }
            // Guarantee the channel exists FIRST: pointing the deep link at
            // a missing channel id opens a broken/empty screen.
            PracticeProMessagingService.ensureChannel(getContext(), channelId);
            Intent intent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            intent.putExtra(Settings.EXTRA_CHANNEL_ID, channelId);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", "channel");
            ret.put("channelId", channelId);
            call.resolve(ret);
        } catch (Exception e) {
            android.util.Log.e(TAG, "openChannelSettings failed", e);
            call.reject("Failed to open channel settings: " + e.getMessage());
        }
    }

    @PluginMethod
    public void listChannels(PluginCall call) {
        try {
            JSArray channels = new JSArray();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager nm = (NotificationManager)
                        getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    List<NotificationChannel> existing = nm.getNotificationChannels();
                    for (NotificationChannel ch : existing) {
                        JSObject c = new JSObject();
                        c.put("id", ch.getId());
                        c.put("name", String.valueOf(ch.getName()));
                        c.put("importance", ch.getImportance());
                        c.put("hasSound", ch.getSound() != null);
                        channels.put(c);
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("channels", channels);
            call.resolve(ret);
        } catch (Exception e) {
            android.util.Log.e(TAG, "listChannels failed", e);
            call.reject("Failed to list channels: " + e.getMessage());
        }
    }

    /** Post a REAL preview notification on the channel so the user hears
     *  (and sees) exactly how that category will alert. */
    @PluginMethod
    public void postTestNotification(PluginCall call) {
        String channelId = call.getString("channelId");
        String title = call.getString("title");
        String body = call.getString("body");
        if (channelId == null || channelId.isEmpty()) {
            call.reject("channelId is required");
            return;
        }
        try {
            Context ctx = getContext();
            PracticeProMessagingService.ensureChannel(ctx, channelId);
            String safeTitle = title == null || title.isEmpty()
                    ? PracticeProMessagingService.friendlyChannelName(channelId) : title;
            String safeBody = body == null || body.isEmpty()
                    ? "This is how " + PracticeProMessagingService.friendlyChannelName(channelId)
                        + " alerts will look and sound." : body;
            String tag = PREVIEW_TAG_PREFIX + channelId;
            NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, channelId)
                    .setSmallIcon(ctx.getResources().getIdentifier(
                            "ic_notification", "drawable", ctx.getPackageName()))
                    .setColor(0xFF16A34A)
                    .setContentTitle(safeTitle)
                    // Same clean native row as real notifications: standard
                    // BigTextStyle, standard header slots, no setNumber.
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                    .setWhen(System.currentTimeMillis())
                    .setShowWhen(true)
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_HIGH);
            NotificationManagerCompat.from(ctx).notify(
                    tag, PracticeProMessagingService.stableId(tag), builder.build());
            JSObject ret = new JSObject();
            ret.put("posted", true);
            ret.put("channelId", channelId);
            call.resolve(ret);
        } catch (Exception e) {
            android.util.Log.e(TAG, "postTestNotification failed", e);
            call.reject("Failed to post preview: " + e.getMessage());
        }
    }

    /** UNIFIED PASS (2026-12-15): set a channel's sound to one of the
     *  BUNDLED alert chimes (res/raw). Android freezes a channel's sound
     *  at first creation, so this deletes + recreates the channel with the
     *  chosen sound — the one sanctioned way to change it programmatically
     *  (the user's other per-channel choices for this channel reset, which
     *  is the expected consequence of picking a new sound). For any sound
     *  on the device, the user still uses openChannelSettings — the native
     *  picker stays the unrestricted path. */
    @PluginMethod
    public void setChannelSound(PluginCall call) {
        String channelId = call.getString("channelId");
        String soundName = call.getString("sound"); // e.g. "notification" | "chime_soft" | "chime_alert" | "chime_urgent" (no extension)
        if (channelId == null || channelId.isEmpty()) {
            call.reject("channelId is required");
            return;
        }
        if (soundName == null || soundName.isEmpty()) {
            call.reject("sound is required (bundled chime name, no extension)");
            return;
        }
        // Only bundled resources — never an arbitrary path (the raw name is
        // resolved through getIdentifier, which ignores paths anyway).
        if (!soundName.matches("[a-z0-9_]+")) {
            call.reject("Invalid sound name");
            return;
        }
        try {
            Context ctx = getContext();
            int resId = ctx.getResources().getIdentifier(soundName, "raw", ctx.getPackageName());
            if (resId == 0) {
                call.reject("Bundled sound not found: " + soundName);
                return;
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                JSObject pre = new JSObject();
                pre.put("applied", false); // pre-8.0: no channels, nothing to set
                call.resolve(pre);
                return;
            }
            NotificationManager nm = (NotificationManager)
                    ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                call.reject("NotificationManager unavailable");
                return;
            }
            android.media.AudioAttributes attrs = new android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            int importance = PracticeProMessagingService.importanceFor(channelId);
            String name = PracticeProMessagingService.friendlyChannelName(channelId);
            // Delete + recreate with the new sound: the ONLY way to change a
            // channel's sound after creation on Android 8+.
            nm.deleteNotificationChannel(channelId);
            NotificationChannel ch = new NotificationChannel(channelId, name, importance);
            ch.setDescription("PracticePro notifications");
            ch.setSound(android.net.Uri.parse(
                    "android.resource://" + ctx.getPackageName() + "/" + resId), attrs);
            ch.enableVibration(true);
            nm.createNotificationChannel(ch);
            JSObject ret = new JSObject();
            ret.put("applied", true);
            ret.put("channelId", channelId);
            ret.put("sound", soundName);
            call.resolve(ret);
        } catch (Exception e) {
            android.util.Log.e(TAG, "setChannelSound failed", e);
            call.reject("Failed to set channel sound: " + e.getMessage());
        }
    }
}
