# Playback diagnostics

> [!TIP]
> Remove personal data and secrets before sharing diagnostics. The client-side sanitizer is defense-in-depth, not a guarantee that every third-party log or screenshot is safe. See [Engineering Roadmap](ROADMAP.md).


Vibe On keeps a bounded in-memory playback diagnostic history through `getPlaybackDiagnostics()` in `src/services/playbackDiagnostics.ts`.

- The buffer retains at most 100 recent stream-recovery events.
- Events include timestamps, song IDs, and HTML media error codes.
- Signed stream URLs and request headers are intentionally not recorded.
- Use `clearPlaybackDiagnostics()` when resetting a local debugging session.

This is a developer-facing diagnostic foundation, not a user-visible support panel. A future support UI should require explicit user action before sharing diagnostic data.

## Android Media3 state interpretation

Media3 exposes two different signals:

- `playWhenReady` represents playback intent. A transition to `false` is the pause signal that should be reflected in Redux (including audio-focus loss).
- `isPlaying` represents whether audio is actually advancing. It is also `false` while a selected track is buffering or the player is transitioning between states.

Do not dispatch Redux `pauseMusic()` from `isPlaying=false` alone. During a track change, Media3 can temporarily stop rendering audio while keeping `playWhenReady=true`; treating that temporary state as a user pause creates a pause/resume flicker and can interrupt track transitions. The Android player listener now uses playback intent for pause decisions and uses `isPlaying=true` only as a positive reconciliation signal.

When investigating a reported pause, correlate the song ID, Media3 `playWhenReady` transition/reason, playback state, and Redux pause-dispatch trace. A pause stack originating in the Android bridge is not sufficient evidence of a user pressing Pause.


## Android: preserve playback across app minimize/resume

Media3 playback is owned by `VibeOnPlaybackService`, which can outlive the Capacitor Activity/WebView. When the WebView is recreated, the Player component must first inspect the existing Media3 session before setting a media item.

- If the native session already contains the same song and is in BUFFERING or READY, reuse it. Do not call `setMediaItem()` again: that resets ExoPlayer's position.
- Sync the current native position back into the playback checkpoint and Redux state when adopting the existing item.
- Only load a new media item when the song changes, the native item is absent/ended, or the source URL changes during the current WebView mount (for example, a quality change).
- Validate by starting a track, minimizing the Android app for at least 30 seconds, and reopening it. The same track should continue at its existing position; also verify a track change and quality change still load correctly.

## Android notification: Next track

The Media3 session exposes a **Next** media-button preference as a custom session command. The native playback service forwards that command through the Capacitor `nextTrackRequested` event; `Player` handles it with the same `playNextInQueue(true)` Redux action used by the in-app Next control.

- The notification keeps a Play/Pause control and adds Next in the forward slot.
- Next follows the current Redux queue, shuffle, and manual-skip behavior rather than maintaining a second native queue.
- This requires the Capacitor WebView/plugin to be alive so the Redux queue can handle the request. A process-death-safe native queue is not part of this change.
- Validate on a physical Android device: start playback with at least two queued songs, collapse the app, tap Next in the media notification, and confirm the next queued song starts and the title/artwork update. Repeat with shuffle enabled and at the end of the queue.

## Diagnosing Android pause and track-position transitions

The native bridge forwards Media3's `playWhenReady` change reason with every playback-intent event. The diagnostic trace records both the numeric reason and its readable name:

| Reason | Meaning |
| --- | --- |
| `user-request` | A controller/user explicitly changed playback intent. |
| `audio-focus-loss` | Android audio focus was lost. |
| `audio-becoming-noisy` | An output route became noisy (for example, headset disconnect). |
| `remote` | Playback intent changed through a remote controller. |
| `end-of-media-item` | Media3 changed intent at the end of an item. |
| `unknown` | A reason code not mapped by this app version. |

When a new song is selected, Redux resets `currentTime` to zero in the same reducer transition. Native position polling and source-resolution callbacks must still verify the active media ID before publishing a position, because asynchronous native reads can finish after a queue transition.

For a reported pause, compare `changeReasonName` with the Redux pause-dispatch trace. A `user-request` is not proof of a notification tap specifically; it can originate from any Media3 controller.


## Rejecting stale native events after a track switch

The `VibeOnPlayback` bridge includes the active Media3 `mediaId` in `playbackIntentChanged`, `playbackChanged` and `playbackEnded` events. `Player` compares that ID with the currently selected Redux song before acting on an event. Empty IDs and events for a previous track are ignored. This is important when users skip quickly or when a delayed native callback arrives during a queue transition: an old `STATE_ENDED` event must not advance the new song, and an old pause/play intent must not overwrite its state.

The bridge event identity check is covered by `nativePlaybackService.test.ts`. Physical-device validation is still required for lock-screen and headset events under rapid track changes.
