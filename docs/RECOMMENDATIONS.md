# VibeOn Recommendations & Discovery

## Current UI

Recommendations are surfaced primarily on Home. The first implementation reuses existing music-provider feeds and listening history; it does not introduce a new navigation destination or a paid recommendation service.

| Surface | What appears | Current source |
|---|---|---|
| Home — Made for You | Daily Mix | Suggestions for up to three recently played tracks |
| Home — Discover Weekly | Fresh track rotation | Latest-song feed, falling back to trending tracks |
| Home — Because You Like | Tracks matching recently played artists | Artist names in recent history, matched against latest and trending feeds |
| Home — Your Vibe Right Now | Mood-oriented playlists | Existing Chill, Meditation and Workout playlist feeds, falling back to top playlists when mood feeds are unavailable |
| Player — Song Radio | Contextual next-track suggestions and automatic queue replenishment | Existing per-song suggestions endpoint and one-hour Redux cache |

The Home recommendation sections are deliberately conditional. Empty feeds do not produce empty cards. A new listener can still see fresh/trending discovery and top playlists; artist-based recommendations appear after listening history exists.

## Current ranking behaviour

Daily Mix combines suggestion responses for the three most recent tracks, deduplicates by provider song ID, removes tracks from the latest 20 recently played entries, and ranks candidates by how many seed tracks recommended them. Ties preserve provider response order.

The confidence-aware taste profile uses account-scoped listening events:
- Signed-in users: private cloud events from `public.listening_events`, combined with that account's locally pending events. This allows the profile to follow the same account across devices after the Supabase migration is deployed.
- Guests: only unowned events stored on the current device. Guest events are never uploaded or mixed into a signed-in profile.
- If cloud reads are unavailable (including before the migration is deployed), signed-in users fall back to locally stored events owned by that account.

The profile weights favourites strongly, completed listening positively, replays as stronger positive evidence, very early skips negatively, and decays older evidence with a 45-day half-life. Confidence depends on evidence volume and distinct-track coverage, so sparse histories stay close to provider order. Artist affinity reranks Daily Mix and Song Radio candidates, with a small diversity guard to prevent one artist from filling the top results. This is a lightweight heuristic, not a learned model.

The other Home sections remain feed-based rather than machine-learned:
- Discover Weekly is a fresh-feed presentation, not a seven-day editorial or algorithmic playlist.
- Because You Like uses artist-name overlap. It does not yet use audio embeddings, genre or mood metadata.
- Your Vibe Right Now reuses existing mood playlist feeds. It does not infer a real-time mood from sensors or private data.

## Privacy and account behaviour

The player records minimal listening-session events in a dedicated IndexedDB database. It captures track metadata, accumulated forward-playback time, completion percentage, playback speed, session start time and an end reason. The same session record is updated periodically rather than creating a row for every media timeupdate. Manual Next is marked as a skip; natural end-of-track is marked completed; explicit favourite additions are stored as separate interactions. Replay detection checks prior local sessions across app launches.

Guest events remain on the current device and are never retroactively assigned to an account after sign-in. Events created while signed in are tagged with that account at creation time and synced asynchronously to `public.listening_events`. The table is protected by owner-scoped RLS; event IDs are idempotent per user, sync is batched, and successful uploads are marked locally to avoid repeated transfer. Sign-out/account switches stop the previous account's pending batches. No anonymous uploads or cross-account reads are permitted. Sync failures are best-effort and retry on a later app start, sign-in, or network reconnect.

For recommendation reads, the current authenticated user ID is obtained from Supabase Auth and included in the query; RLS remains the enforcement boundary. Local events are filtered by their immutable owner ID before profile construction. A signed-in profile never consumes guest events or another account's local events. Cloud and local copies are merged by immutable event ID to prevent double-counting. Cloud reads are bounded to the most recent 180 days and at most 2,000 events per profile refresh; the in-memory result is cached for 60 seconds. Cloud profile loading is asynchronous and does not block playback.

Analytics persistence is best-effort and failures are isolated from playback. Position jumps (seeks, stale callbacks and large gaps) are not counted as listened time. Native Media3 and HTML audio both feed the same recorder. The existing offline-download IndexedDB database is untouched.

## Deployment dependency

The migration `supabase/migrations/20261223000000_authenticated_listening_events.sql` must be applied to the target Supabase project before cross-device profile reads can return cloud history. Until then, the app falls back to the current account's locally owned events. The migration has not been applied by this code change.

## Planned evolution

1. (Implemented) Attribute Song Radio auto-enqueued and end-of-queue playback as `radio` + `autoplay`; manual queue actions remain `queue` + `intentional`.
2. (Implemented) Persist guest events locally and sync only events created during an authenticated account session, using idempotent event IDs and strict Supabase RLS.
3. (Implemented) Build a confidence-aware taste profile from listening behaviour, favourites, replays, skips and recency.
4. (This milestone) Load signed-in taste history across devices while keeping guest and account profiles isolated.
5. Separate candidate generation, ranking and diversity further; add freshness and exploration without allowing popularity to dominate.
6. Measure discovery quality (recommendation-to-play conversion, early skips, saves, repeat listens and new-artist discovery), not just total listening time.
7. Add richer explanations and experiments only after the underlying signals are reliable.

No LLM or paid ML service is required for these stages. Candidate sources and ranking signals must degrade gracefully when provider metadata or recommendation endpoints are unavailable.

## Engineering constraints

- Recommendation fetching must remain asynchronous and must never block playback.
- Deduplicate by stable provider song ID and immutable event ID.
- Keep stale-cache and provider fallback behaviour.
- Do not infer genre, mood or acoustic features unless the provider actually supplies reliable metadata.
- Preserve artist and track diversity; avoid repeatedly recommending tracks from the recent-history window.
- Enforce account isolation in both local event selection and cloud queries; RLS is mandatory.
- Do not claim cross-device personalisation is active in production until the Supabase migration is applied.
