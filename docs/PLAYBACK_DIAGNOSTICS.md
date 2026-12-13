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
