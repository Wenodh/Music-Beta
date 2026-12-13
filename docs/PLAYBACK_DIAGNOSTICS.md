# Playback diagnostics

> [!TIP]
> Remove personal data and secrets before sharing diagnostics. The client-side sanitizer is defense-in-depth, not a guarantee that every third-party log or screenshot is safe. See [Engineering Roadmap](ROADMAP.md).


Vibe On keeps a bounded in-memory playback diagnostic history through `getPlaybackDiagnostics()` in `src/services/playbackDiagnostics.ts`.

- The buffer retains at most 100 recent stream-recovery events.
- Events include timestamps, song IDs, and HTML media error codes.
- Signed stream URLs and request headers are intentionally not recorded.
- Use `clearPlaybackDiagnostics()` when resetting a local debugging session.

This is a developer-facing diagnostic foundation, not a user-visible support panel. A future support UI should require explicit user action before sharing diagnostic data.
