package com.auralis.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.core.content.ContextCompat;

public class AudioForegroundService extends Service {
    static final String CONTROL = "com.auralis.mobile.MEDIA_CONTROL";
    private static final String CHANNEL_ID = "auralis_media_playback";
    private static final int NOTIFICATION_ID = 1001;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable expire = this::stopSelf;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private MediaSession session;
    private boolean paused;

    // Service and plugin share the main looper. Coalesce changes while Android
    // starts the service, and never restart it just to change track metadata.
    private static AudioForegroundService running;
    private static boolean starting;
    private static String status = "idle", title = "", artist = "";

    static void sync(Context context, String state, String name, String by) {
        status = state;
        title = name;
        artist = by;
        if (running != null) {
            running.refresh();
        } else if (!starting && ("playing".equals(state) || "loading".equals(state))) {
            ContextCompat.startForegroundService(context, new Intent(context, AudioForegroundService.class));
            starting = true;
        }
    }

    private void control(String command) {
        sendBroadcast(new Intent(CONTROL).setPackage(getPackageName()).putExtra("command", command));
    }

    @Override public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        session = new MediaSession(this, "Auralis");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { control("play"); }
            @Override public void onPause() { control("pause"); }
            @Override public void onSkipToNext() { control("next"); }
            @Override public void onSkipToPrevious() { control("previous"); }
        });
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        starting = false;
        running = this;
        if (intent != null && intent.getAction() != null) {
            control(intent.getAction());
        }
        refresh();
        return START_NOT_STICKY;
    }

    private void refresh() {
        handler.removeCallbacks(expire);
        paused = "paused".equals(status);
        boolean loading = "loading".equals(status);
        boolean active = loading || "playing".equals(status);
        session.setMetadata(new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist).build());
        int state = paused ? PlaybackState.STATE_PAUSED :
            loading ? PlaybackState.STATE_BUFFERING : PlaybackState.STATE_PLAYING;
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE |
                PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT |
                PlaybackState.ACTION_SKIP_TO_PREVIOUS)
            .setState(state, PlaybackState.PLAYBACK_POSITION_UNKNOWN, paused ? 0f : 1f).build());
        try {
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (RuntimeException error) {
            Log.e("Auralis", "Cannot start media notification", error);
            stopSelf();
            return;
        }
        session.setActive(active || paused);
        if (active) {
            acquireLocks();
            if (loading) handler.postDelayed(expire, 120_000L);
        } else {
            releaseLocks();
            // Keep the transport available for a short pause or a track handoff.
            handler.postDelayed(expire, paused ? 300_000L : 2_000L);
        }
    }

    private Notification.Action action(int icon, String name, String command) {
        Intent intent = new Intent(this, AudioForegroundService.class).setAction(command);
        PendingIntent tap = PendingIntent.getService(this, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(icon, name, tap).build();
    }

    private Notification buildNotification() {
        Intent open = new Intent(this, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID) : new Notification.Builder(this);
        return builder.setContentTitle(title)
            .setContentText(artist)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setOngoing(!paused)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .addAction(action(android.R.drawable.ic_media_previous, "Previous", "previous"))
            .addAction(paused ? action(android.R.drawable.ic_media_play, "Play", "play")
                              : action(android.R.drawable.ic_media_pause, "Pause", "pause"))
            .addAction(action(android.R.drawable.ic_media_next, "Next", "next"))
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2))
            .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Auralis Playback",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Keeps audio playing smoothly in the background");
            channel.setShowBadge(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private void acquireLocks() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Auralis:AudioPlayback");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null) {
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {
        }

        try {
            if (wifiLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifiLock = wm.createWifiLock(mode, "Auralis:AudioWifi");
                    wifiLock.setReferenceCounted(false);
                }
            }
            if (wifiLock != null && !wifiLock.isHeld()) {
                wifiLock.acquire();
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {
        }
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(expire);
        running = null;
        starting = false;
        session.release();
        releaseLocks();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
