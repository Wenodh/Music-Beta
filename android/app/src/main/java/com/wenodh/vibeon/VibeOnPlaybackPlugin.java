package com.wenodh.vibeon;

import android.net.Uri;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.util.UUID;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import androidx.core.content.ContextCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;

/** Capacitor control plane for the process-independent Media3 playback service. */
@CapacitorPlugin(name = "VibeOnPlayback")
public final class VibeOnPlaybackPlugin extends Plugin {
    private MediaController controller;
    // Tracks playback changes initiated through this Capacitor bridge.
    // Media3 uses the same USER_REQUEST reason for app and notification actions.
    private final java.util.ArrayDeque<Boolean> pendingAppPlaybackIntents = new java.util.ArrayDeque<>();

    private synchronized void recordAppPlaybackIntent(MediaController player, boolean shouldPlay) {
        if (player.getPlayWhenReady() != shouldPlay) pendingAppPlaybackIntents.addLast(shouldPlay);
    }

    private synchronized boolean consumeAppPlaybackIntent(boolean playWhenReady) {
        Boolean expected = pendingAppPlaybackIntents.peekFirst();
        if (expected == null || expected != playWhenReady) return false;
        pendingAppPlaybackIntents.removeFirst();
        return true;
    }
    private ListenableFuture<MediaController> controllerFuture;
    private Player.Listener playerListener;
    private static volatile VibeOnPlaybackPlugin activePlugin;

    @Override
    public void load() {
        // Do not bind/start the playback service during app launch. Media3 is
        // initialized on first playback command to keep startup independent of
        // native audio/service initialization.
        super.load();
        activePlugin = this;
    }

    static void dispatchNextTrackRequest() {
        VibeOnPlaybackPlugin plugin = activePlugin;
        if (plugin != null) {
            JSObject payload = new JSObject();
            payload.put("source", "android-media-notification");
            plugin.notifyListeners("nextTrackRequested", payload);
        }
    }
    private static String getPlayWhenReadyChangeReasonName(int reason) {
        switch (reason) {
            case Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST: return "user-request";
            case Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS: return "audio-focus-loss";
            case Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY: return "audio-becoming-noisy";
            case Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE: return "remote";
            case Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM: return "end-of-media-item";
            default: return "unknown";
        }
    }

    private String currentMediaId() {
        if (controller == null || controller.getCurrentMediaItem() == null) return "";
        return controller.getCurrentMediaItem().mediaId;
    }

    private void connectController() {
        if (controllerFuture != null) return;
        SessionToken token = new SessionToken(getContext(),
                new android.content.ComponentName(getContext(), VibeOnPlaybackService.class));
        controllerFuture = new MediaController.Builder(getContext(), token).buildAsync();
        controllerFuture.addListener(() -> {
            try {
                controller = controllerFuture.get();
                playerListener = new Player.Listener() {
                    @Override public void onMediaItemTransition(MediaItem mediaItem, int reason) {
                        JSObject transition = new JSObject();
                        transition.put("mediaId", mediaItem == null ? "" : mediaItem.mediaId);
                        transition.put("reason", reason);
                        notifyListeners("mediaItemTransition", transition);
                    }
                    @Override public void onPlaybackStateChanged(int state) {
                        if (state == Player.STATE_ENDED) {
                            JSObject ended = new JSObject();
                            ended.put("mediaId", currentMediaId());
                            notifyListeners("playbackEnded", ended);
                        }
                    }
                    @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                        // Suppress app-command acknowledgements; only external session actions reach React.
                        if (consumeAppPlaybackIntent(playWhenReady)) return;
                        JSObject intent = new JSObject();
                        intent.put("mediaId", currentMediaId());
                        intent.put("playWhenReady", playWhenReady);
                        intent.put("audioFocusLoss", reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS);
                        intent.put("changeReason", reason);
                        intent.put("changeReasonName", getPlayWhenReadyChangeReasonName(reason));
                        notifyListeners("playbackIntentChanged", intent);
                    }

                    @Override public void onIsPlayingChanged(boolean isPlaying) {
                        JSObject state = new JSObject();
                        state.put("mediaId", currentMediaId());
                        state.put("isPlaying", isPlaying);
                        notifyListeners("playbackChanged", state);
                    }
                };
                controller.addListener(playerListener);
            } catch (Exception error) {
                android.util.Log.e("VibeOnPlayback", "Media3 controller connection failed", error);
                controllerFuture = null;
            }
        }, ContextCompat.getMainExecutor(getContext()));
    }

    private MediaController requireController(PluginCall call) {
        if (controller == null) connectController();
        if (controller == null) {
            call.reject("Native playback service is not connected yet");
            return null;
        }
        return controller;
    }

    @PluginMethod
    public void setMediaItem(PluginCall call) {
        MediaController player = requireController(call);
        if (player == null) return;
        String uri = call.getString("uri");
        String base64 = call.getString("base64");
        if ((uri == null || uri.trim().isEmpty()) && (base64 == null || base64.isEmpty())) {
            call.reject("A playable media URI or offline audio payload is required");
            return;
        }
        if (base64 != null && !base64.isEmpty()) {
            File cachedAudio = new File(getContext().getCacheDir(), "media3-" + UUID.randomUUID() + ".audio");
            try (FileOutputStream output = new FileOutputStream(cachedAudio)) {
                output.write(Base64.decode(base64, Base64.DEFAULT));
                uri = Uri.fromFile(cachedAudio).toString();
            } catch (Exception error) {
                call.reject("Unable to cache offline audio for native playback", error);
                return;
            }
        }
        MediaMetadata metadata = new MediaMetadata.Builder()
                .setTitle(call.getString("title", "Vibe On"))
                .setArtist(call.getString("artist", ""))
                .setArtworkUri(call.getString("artworkUri") == null ? null : Uri.parse(call.getString("artworkUri")))
                .build();
        MediaItem item = new MediaItem.Builder()
                .setMediaId(call.getString("mediaId", uri == null ? "offline" : uri))
                .setUri(Uri.parse(uri))
                .setMediaMetadata(metadata)
                .build();
        player.setMediaItem(item);
        player.prepare();
        call.resolve();
    }

    @PluginMethod
    public void setQueue(PluginCall call) {
        MediaController player = requireController(call);
        if (player == null) return;
        try {
            JSONArray input = call.getArray("items");
            if (input == null || input.length() == 0) {
                call.reject("Native queue must contain at least one playable item");
                return;
            }
            String activeId = player.getCurrentMediaItem() == null ? "" : player.getCurrentMediaItem().mediaId;
            MediaItem activeItem = player.getCurrentMediaItem();
            long activePosition = player.getCurrentPosition();
            List<MediaItem> items = new ArrayList<>();
            int activeIndex = -1;
            for (int i = 0; i < input.length(); i++) {
                JSONObject entry = input.getJSONObject(i);
                String mediaId = entry.optString("mediaId", "");
                String uri = entry.optString("uri", "");
                if (mediaId.isEmpty() || uri.isEmpty()) continue;
                MediaMetadata metadata = new MediaMetadata.Builder()
                        .setTitle(entry.optString("title", "Vibe On"))
                        .setArtist(entry.optString("artist", ""))
                        .setArtworkUri(entry.optString("artworkUri", "").isEmpty() ? null : Uri.parse(entry.optString("artworkUri")))
                        .build();
                MediaItem item = mediaId.equals(activeId) && activeItem != null
                        ? activeItem
                        : new MediaItem.Builder().setMediaId(mediaId).setUri(Uri.parse(uri)).setMediaMetadata(metadata).build();
                if (mediaId.equals(activeId)) activeIndex = items.size();
                items.add(item);
            }
            if (items.isEmpty()) {
                call.reject("Native queue contains no valid media URLs");
                return;
            }
            if (activeIndex < 0 && activeItem != null) {
                items.add(0, activeItem);
                activeIndex = 0;
            }
            if (activeIndex < 0) activeIndex = 0;
            String repeatMode = call.getString("repeatMode", "none");
            player.setRepeatMode("one".equals(repeatMode) ? Player.REPEAT_MODE_ONE
                    : ("all".equals(repeatMode) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF));
            player.setShuffleModeEnabled(call.getBoolean("shuffle", false));
            player.setMediaItems(items, activeIndex, activeItem == null ? 0 : activePosition);
            player.prepare();
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to update native playback queue", error);
        }
    }

    @PluginMethod public void play(PluginCall call) {
        MediaController p = requireController(call); if (p == null) return;
        recordAppPlaybackIntent(p, true);
        p.play(); call.resolve();
    }
    @PluginMethod public void pause(PluginCall call) {
        MediaController p = requireController(call); if (p == null) return;
        recordAppPlaybackIntent(p, false);
        p.pause(); call.resolve();
    }
    @PluginMethod public void seekTo(PluginCall call) {
        MediaController p = requireController(call); if (p == null) return;
        Double position = call.getDouble("positionMs");
        if (position == null || !Double.isFinite(position) || position < 0) {
            call.reject("positionMs must be a finite non-negative number"); return;
        }
        p.seekTo(position.longValue()); call.resolve();
    }
    @PluginMethod public void setVolume(PluginCall call) {
        MediaController p = requireController(call); if (p == null) return;
        Double volume = call.getDouble("volume");
        if (volume == null || !Double.isFinite(volume)) { call.reject("Invalid volume"); return; }
        p.setVolume((float) Math.max(0d, Math.min(1d, volume))); call.resolve();
    }
    @PluginMethod public void setPlaybackSpeed(PluginCall call) {
        MediaController p = requireController(call); if (p == null) return;
        Double speed = call.getDouble("speed");
        if (speed == null || !Double.isFinite(speed) || speed <= 0) { call.reject("Invalid playback speed"); return; }
        p.setPlaybackSpeed((float) speed.doubleValue()); call.resolve();
    }
    @PluginMethod public void getPlaybackState(PluginCall call) {
        MediaController p = requireController(call); if (p == null) return;
        JSObject state = new JSObject();
        state.put("isPlaying", p.isPlaying());
        state.put("positionMs", p.getCurrentPosition());
        state.put("durationMs", p.getDuration() < 0 ? 0 : p.getDuration());
        state.put("playbackState", p.getPlaybackState());
        state.put("mediaId", p.getCurrentMediaItem() == null ? "" : p.getCurrentMediaItem().mediaId);
        call.resolve(state);
    }

    @Override
    protected void handleOnDestroy() {
        if (controller != null && playerListener != null) controller.removeListener(playerListener);
        if (controllerFuture != null) MediaController.releaseFuture(controllerFuture);
        controller = null;
        if (activePlugin == this) activePlugin = null;
        super.handleOnDestroy();
    }
}
