# VibeOn Recommendations & Discovery

## Current UI

Recommendations are surfaced primarily on Home. The first implementation reuses existing music-provider feeds and local listening history; it does not introduce a new navigation destination or a paid recommendation service.

| Surface | What appears | Current source |
|---|---|---|
| Home — Made for You | Daily Mix | Suggestions for up to three recently played tracks |
| Home — Discover Weekly | Fresh track rotation | Latest-song feed, falling back to trending tracks |
| Home — Because You Like | Tracks matching recently played artists | Artist names in recent history, matched against latest and trending feeds |
| Home — Your Vibe Right Now | Mood-oriented playlists | Existing Chill, Meditation and Workout playlist feeds, falling back to top playlists when mood feeds are unavailable |
| Player — Song Radio | Contextual next-track suggestions and automatic queue replenishment | Existing per-song suggestions endpoint and one-hour Redux cache |

The Home recommendation sections are deliberately conditional. Empty feeds do not produce empty cards. A new listener can still see fresh/trending discovery and top playlists; artist-based recommendations appear after listening history exists.

## Current ranking behaviour

Daily Mix combines suggestion responses for the three most recent tracks, deduplicates by provider song ID, removes tracks from the latest 20 recently played entries, and ranks candidates by how many seed tracks recommended them. Ties preserve provider response order. This replaces random shuffling with a repeatable, explainable heuristic.

The first confidence-aware taste profile is now derived from the local listening-event store. It weights favourites strongly, completed listening positively, replays as stronger positive evidence, very early skips negatively, and decays older evidence with a 45-day half-life. Its confidence depends on evidence volume and distinct-track coverage, so sparse histories stay close to provider order instead of over-personalising. Artist affinity is used to rerank Daily Mix and Song Radio candidates, with a small diversity guard to prevent one artist from filling the top results. This is a lightweight heuristic, not a learned or cross-device profile.

The other Home sections are currently feed-based rather than machine-learned:
- Discover Weekly is a fresh-feed presentation, not a seven-day editorial or algorithmic playlist.
- Because You Like uses artist-name overlap. It does not yet use audio embeddings, genre or mood metadata.
- Your Vibe Right Now reuses existing mood playlist feeds. It does not infer a real-time mood from sensors or private data.

## Privacy and account behaviour

The Home discovery experience still uses the existing Redux recently-played list. The player now also records a minimal listening-session event locally in a dedicated IndexedDB database. It captures track metadata, accumulated forward-playback time, completion percentage, playback speed, session start time and an end reason. The same session record is updated periodically, rather than creating a row for every media timeupdate. Manual Next (including the Android notification action) is marked as a skip; natural end-of-track is marked completed; explicit favourite additions are stored as separate interactions. Replay detection now also checks prior local sessions across app launches. Only a prior completed, skipped or track-changed session with actual listening time counts as a replay; pausing or an interrupted app session does not. Playback source and intent are captured at the entry points currently instrumented: Home, Daily Mix, Search, Queue and Library actions are marked intentional. Uninstrumented and automatic playback paths remain `unknown` rather than being guessed.

Guest events remain on the current device and are never retroactively assigned to an account after sign-in. Events created while signed in are tagged with that account at creation time and synced asynchronously to `public.listening_events`. The table is protected by owner-scoped RLS; event IDs are idempotent per user, sync is batched, and successful uploads are marked locally to avoid repeated transfer. Sign-out/account switches stop the previous account's pending batches. No anonymous uploads or cross-account reads are permitted. Sync failures are best-effort and retry on a later app start, sign-in, or network reconnect. Analytics persistence is best-effort and failures are isolated from playback. Position jumps (seeks, stale callbacks and large gaps) are not counted as listened time. Native Media3 and HTML audio both feed the same recorder. Replay detection is local to this device and bounded by the retained event history; it is not a cross-device taste profile. The existing offline-download IndexedDB database is untouched. Do not describe this as cross-device taste personalisation.

Future event-based personalisation must keep guest and signed-in profiles isolated, use explicit account ownership and RLS for cloud events, and avoid uploading guest listening events to a shared anonymous profile by default.

## Planned evolution

1. (Implemented in this milestone) Attribute Song Radio auto-enqueued and end-of-queue playback as `radio` + `autoplay`; manual queue actions remain `queue` + `intentional`.
2. (Implemented in this milestone) Persist guest events locally and sync only events created during an authenticated account session, using idempotent event IDs and strict Supabase RLS.
3. (Initial version implemented) Build a confidence-aware local artist taste profile from listening behaviour, favourites, replays, skips and recency.
4. Separate candidate generation, ranking and diversity further; add freshness and exploration without allowing popularity to dominate.
5. Upgrade Daily Mix and Player Song Radio to share the ranking engine.
6. Add richer explanations, listening insights and experiments only after the underlying signals are reliable.

No LLM or paid ML service is required for the first stages. Candidate sources and ranking signals must degrade gracefully when provider metadata or recommendation endpoints are unavailable.

## Engineering constraints

- Recommendation fetching must remain asynchronous and must never block playback.
- Deduplicate by stable provider song ID.
- Keep stale-cache and provider fallback behaviour.
- Do not infer genre, mood or acoustic features unless the provider actually supplies reliable metadata.
- Preserve artist and track diversity; avoid repeatedly recommending tracks from the recent-history window.
- Measure discovery quality (recommendation-to-play conversion, early skips, saves, repeat listens and new-artist discovery), not just total listening time.
