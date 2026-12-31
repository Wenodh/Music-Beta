# 🛠️ Vibe On — Canonical Developer Guide

Welcome to the **Vibe On** Canonical Developer Guide. This document serves as the single, comprehensive technical reference for working with the Vibe On project. It details local development setups, the directory structure, the technical architecture, and guides on workflows, optimizations, and troubleshooting.

---

## 🧭 Current implementation status (December 2026)

Use [the engineering roadmap](ROADMAP.md) as the source of truth for active work and validation. This guide is the canonical developer reference; historical audit documents are not live status reports.

### Expanded player theming

The full-screen mobile player reads `state.ui.theme` and follows the app's explicit `darkMode` setting. Light mode uses a light gradient surface, dark readable secondary text, translucent light controls and a low-contrast progress/volume track while preserving album artwork and the visualizer. Dark mode retains the immersive dark surface. OLED mode always stays dark. The More, Lyrics, Queue, Volume and Track Info overlays use the same theme contract. Do not infer the player theme from `prefers-color-scheme` or the device setting; the app's Redux theme is authoritative.

### Runtime boundaries

| Concern | Current behavior | Important limitation |
|---|---|---|
| Web playback | HTML media + Web Audio path | Browser autoplay and background policies still apply |
| Android playback | Capacitor plugin → AndroidX Media3 queue when available | Native equalizer, software boost, visualizer and gapless/crossfade parity remain outstanding |
| Offline media | IndexedDB-backed downloads with quota preflight where supported | Browser quota estimates are advisory; final writes can still fail |
| E2EE | Non-extractable local private key and verified peer fingerprints | A changed peer key must be verified out-of-band before trust is restored |
| Calling | Supabase signaling plus WebRTC ICE configuration | TURN relay requires configured credentials; STUN-only is not reliable across every NAT |
| Diagnostics | Sanitized and bounded local diagnostic history | Sanitization reduces accidental exposure; it does not make client logs a secure secret store |
| Push | Fail-closed placeholder until delivery is implemented | Do not report a push as delivered when no provider transport ran |

### Runtime topology

```mermaid
flowchart TB
  UI[React UI] --> STORE[Redux Toolkit]
  UI --> SERVICES[Domain services]
  SERVICES --> MUSIC[Music API provider]
  SERVICES --> DB[IndexedDB / local storage]
  SERVICES --> SB[Supabase Auth / Postgres / Realtime]
  SERVICES --> WEBRTC[WebRTC + ICE service]
  SERVICES --> NATIVE[Capacitor native bridge]
  NATIVE --> MEDIA3[Android Media3 service]
  SERVICES --> LOGS[Sanitized diagnostics]
```

### Search state and clearing

Search UI state is shared through the `musicPlayer` Redux slice. Use `clearSearchState()` whenever a user dismisses or clears a search: it resets results, query, loading and error together. The navbar input mirrors the shared query and cancels its debounce/in-flight request when another screen clears it. Avoid clearing only `searchedSongs` because a stale `searchError` or query can keep the search overlay visible across routes.

## 🏗️ Technical Architecture Overview

Vibe On is a high-performance, hybrid single-page application built on a modern web stack and wrapped for native mobile platforms using Capacitor.

```
       ┌────────────────────────────────────────────────────────┐
       │                       UI Layer                         │
       │  Modern Glassmorphism / Cyber Themes / Plus Jakarta    │
       │     React 19 / TypeScript / Tailwind CSS / Framer Motion Pages      │
       └───────────────┬────────────────────────┬───────────────┘
                       │                        │
                       ▼                        ▼
       ┌────────────────────────┐      ┌────────────────────────┐
       │   Redux Store State    │◄────►│   Group Session Hook   │
       │ (musicPlayer, library) │      │      (useSession)      │
       └───────────────┬────────┘      └────────┬───────────────┘
                       │                        │
                       ▼                        ▼
       ┌────────────────────────┐      ┌────────────────────────┐
       │     Dual-Buffer        │      │    Supabase Client     │
       │   HTML5 Audio Engine   │      │ (OAuth / Realtime / DB)│
       └───────────────┬────────┘      └────────────────────────┘
                       │
                       ▼
       ┌────────────────────────┐
       │    Browser IndexedDB   │
       │ (Offline song caching) │
       └────────────────────────┘
```

### Core Architecture Components (Actual vs. Future)

To assist developers, we separate features currently implemented in the codebase from those planned for subsequent updates:

#### 1. Audio Engines & Playback (Actual: Dual-Buffer Player)
* **Implemented (Current)**: Managed by Redux state (`musicPlayerSlice.ts`) coupled with `Player.tsx`. It implements a dual-buffer system utilizing two persistent HTML5 `Audio` elements (`audioRefA` and `audioRefB`). This supports gapless audio preloading of the next track when the current one reaches 80% or has <30s remaining, and crossfading transitions with adjustable durations.
* **Playback clock (updated)**: The live position is published through `playbackPositionStore.ts`, an in-memory external store. The scrubber writes progress directly through its own ref/CSS variable, lyrics and mobile now-playing subscribe independently, and group-session drift reads the same clock. Redux no longer receives a position action every two seconds. A compact `playbackCheckpoint.ts` snapshot is written every 15 seconds and on pause, seek, unload, or backgrounding; Redux Persist excludes the live clock from its frequently-written root snapshot and restores it from the matching song checkpoint.
* **Crossfade lifecycle**: Crossfade playback, volume ramps, and cleanup must use the exact element returned by `prepareAudioForSource()`. A generation token invalidates pending async preparation and active fade intervals when the selected track changes, playback is paused, or Player unmounts. Live volume changes update the fade ramp and its cancellation restore level.
* **Planned (Future)**: Migration to a standalone `PlaybackManager` singleton orchestrating multiple independent local audio engine abstractions (`NativeAudioEngine`, `HLSAudioEngine`) and remote casting platforms (`RemotePlaybackEngine`).

#### 2. Provider System (Actual: JioSaavn Service Integration)
* **Implemented (Current)**: Integrates a two-host resilient provider chain: primary `https://jiosaavn-api-cyan-theta.vercel.app`, then secondary `https://elitejiosaavn-api.vercel.app`. `musicApiService.ts` owns per-provider retries/circuit breakers, request deduplication, stale-while-revalidate, and bounded IndexedDB caching. The constants URL points to the primary provider; service-backed consumers strip the origin and let the provider chain select the actual host. Lyrics use LRCLIB as an independent source and route their JioSaavn fallback through `musicApiService.fetchWithFallback()`.
* **Planned (Future)**: A modular `AudioSDK` exposing unified contracts for plug-and-play providers (e.g. `LibriVoxProvider`, `RadioBrowserProvider`, `PodcastIndexProvider`) orchestrated by a centralized `ProviderRegistry`.

#### 3. Storage & Downloads (Actual: IndexedDB helpers)
* **API cache policy (updated)**: User-configurable TTLs are categorized by search, trending, latest, artist, album, playlist, recommendations, lyrics, and catalog. IndexedDB is the primary persistent API cache; localStorage is only a fallback and its full snapshot writes are debounced. LRU access metadata is persisted at most once per cache key per minute. Workbox uses NetworkFirst for JSON `/api/` responses from both configured Vercel API hosts and does not cache audio streams.
* **Implemented (Current)**: Employs a promise-based client-side IndexedDB wrapper (`src/utils/db.ts`) with a database named `vibeon_offline` containing a `songs` store. Stores full raw audio and artwork cover images as binary blobs.
* **Planned (Future)**: A structured `DownloadManager` running download operations sequentially as queue items, utilizing concurrency throttles and checking hardware states (WiFi-only downloads).

#### 4. Device & Platform Bridge (Actual: Capacitor & MediaSession APIs)
* **Implemented (Current)**: Capacitor v8 wraps web builds into native Android components. It handles native physical back button routines, custom OAuth redirects, and application exit tasks inside `App.tsx`. Standard web browser `navigator.mediaSession` handles background OS notification controls and media states inside `Player.tsx`.
* **Planned (Future)**: Centralized `PlatformIntegrationManager` adapter orchestrating MediaSession, native notification interfaces, wearable endpoints, and deep-linking under single contracts.

#### 5. Sync & Collaboration (Actual: Realtime Session Channel & Direct P2P)
* **Implemented (Current)**:
  * **Group Listening Sessions (`useSession.ts`, `SessionModal.tsx`)**: State synchronization for Group Sessions leverages Supabase Broadcast and Presence channels (`room:ROOM_CODE`) with public discovery via `partyService.ts` and `room:lobby` broadcast fallback. Features mobile full-screen layout (`h-[100dvh]`), adaptive light/dark theme tokens, Now Playing banner, and switchable chat & voice participants.
  * **Direct Friends Communication (`useDirectCommunication.ts`, `FriendsModal.tsx`, `friendsDb.ts`)**: 1-on-1 direct messaging and ringing WebRTC voice calls using user personal channels (`user:USER_ID`). Features message acknowledgment (`message_ack`) and read receipts (`message_seen`) with status checkmarks ('sent', 'delivered', 'seen'), automatic contact addition of senders, persistent anonymous IDs in `localStorage` (`vibeon_user_code`), and local IndexedDB isolation (`vibeon_friends`). Chat messages and call logs can be deleted locally; sender-scoped message-sequence high-water marks are retained after chat deletion so each participant's replay protection remains independent and effective. Deletion is device-local and does not retract messages from another participant's device. Calling reliability uses `callReliability.ts` for bounded ICE-restart backoff, media-permission error classification, and quality scoring. `useDirectCommunication.tsx` refreshes ICE configuration on disconnect/failure, network-online and app-visibility changes, samples `RTCPeerConnection.getStats()` for RTT/jitter/packet loss/bitrate, and maintains a single queued waiting caller. `nativeCallNotificationService.ts` bridges Android foreground-call service, incoming-call Answer/Decline notifications, ongoing-call Mute/End actions, audio focus, headset removal, and speaker routing. `VibeOnCallForegroundService` holds a partial wake lock and foreground notification while a call is active; it cannot guarantee recovery after Android force-stop or process death. Incoming-call notifications are emitted only after the app's live Realtime connection receives the invitation; there is no FCM/native wake-up path for a force-stopped app. Browser tests cover desktop Chromium and mobile Chromium emulation; physical Android runtime behavior still requires device validation.
  * **Cloud Library & Settings Sync**: Shared favorites, playlists, and settings synchronize via Supabase database tables with Row-Level Security (`user_settings`, `favorites`, `playlists`, `listening_history`).
* **Planned (Future)**: A local `SyncManager` queue persisting actions as immutable `SyncOperation` instances, replaying logs against Supabase databases with version-based conflict resolution.

---

## 🚀 Local Development Setup

### Prerequisites
* **Node.js**: v22.0.0 or higher.
* **Java Development Kit (JDK)**: JDK 21 (required for Capacitor Android builds).
* **Android Studio**: Installed with SDK platforms and virtual emulators (for Android development).

### TypeScript & Quality Checks
- Run `npm run typecheck` to type-check application source files with the repository TypeScript project configuration. This is separate from Vite's production build, which transpiles TypeScript but does not perform full type checking.
- Run `npm run lint` for ESLint checks, `npm test` for unit and integration coverage, and `npm run build` for production assets. GitHub Actions runs these quality gates on pull requests.

### Runtime Error Handling & API Contracts
- `musicApiService` validates known music response envelopes and entity/collection shapes before caching; malformed provider payloads are rejected so error pages are not cached as successful content.
- `errorHandlingService` normalizes cancellation, network, rate-limit, client, and server failures and reports safe metadata without logging raw request/response bodies.
- Lazy chunk recovery is limited to one reload per minute; repeated chunk failures surface through the React error boundary instead of causing an infinite reload loop.
- Redux serializability checks remain enabled; only Redux Persist lifecycle actions are excluded.

### Calling Reliability Checks
- Run `npm test` for unit and integration coverage.
- Run `npm run test:e2e` for desktop Chromium and mobile Chromium-emulation WebRTC negotiation, stats, and ICE-restart coverage.
- Run the Android build workflow to compile the Capacitor foreground-call service and notification action bridge; validate lock-screen behavior on a physical Android device or emulator before release.

### Android build reference
- Current Android release candidate: **1.0.8 (versionCode 12)**. Gradle and the About screen read `version` and `androidVersionCode` from root `package.json`; update both fields together for every Play submission.
- Follow the [Android Build Guide](../android/BUILD_INSTRUCTIONS.md) for the checked-in Gradle wrapper, JDK 21, SDK 36, debug APK and signed release bundle commands. PR/main builds produce debug APKs; version tags (`vX.Y.Z`) produce signed release APK/AAB artifacts when the required GitHub Actions signing secrets are configured.
- The Android app currently targets SDK 36 with min SDK 24. A successful build is not a substitute for the physical-device scenarios in the [Android Media Test Matrix](ANDROID_MEDIA_TEST_MATRIX.md).

### Setup Steps
1. **Clone and Install Dependencies**:
   ```bash
   npm ci
   ```
2. **Setup Environment Variables**:
   Create a `.env` file in the root repository folder:
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY
   ```
   Use the same real Supabase project URL and public anon/publishable key for web and Android builds. These are public client configuration values, not service-role credentials. Never put a service-role key in a Vite variable.

   For Vercel, add both variables to the environments used for deployment. For GitHub Actions, add repository Actions secrets named `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (Settings → Secrets and variables → Actions); the Android and production-build workflows read these secrets. The test workflows intentionally use isolated dummy values because their Supabase interactions are mocked. For a local Android APK, make sure the real variables are present in the local build environment before running `npm run build` and `npx cap sync android`. Vite embeds them into `dist`; rebuilding and syncing is required after changing them.
3. **Run Dev Server**:
   ```bash
   npm run dev
   ```
4. **Build Production Assets**:
   ```bash
   npm run build
   ```

---

## 📱 Android Build & Google OAuth Setup

Vibe On uses Capacitor to bridge and build native Android packages. In addition, user registration via Google OAuth requires exact fingerprint mappings.

### Native Android Compilation
1. Compile the React assets:
   ```bash
   npm run build
   ```
2. Sync the compiled build assets with Capacitor:
   ```bash
   npx cap sync android
   ```
3. Open the Android project in Android Studio for debugging or signing:
   ```bash
   npx cap open android
   ```

### Google OAuth Android Integration

To enable Google OAuth redirection on Android, you must configure SHA-1 fingerprints in both the Google Cloud Console and the Supabase Dashboard.

#### 1. Obtain SHA-1 Fingerprints
* **Debug Fingerprint**: Run inside the `android/` directory:
  ```bash
  ./gradlew signingReport
  ```
  Locate the `SHA1` string under `Variant: debug`.
* **Release Fingerprint**: For signed release keys:
  ```bash
  keytool -list -v -keystore your-release-key.keystore
  ```

#### 2. Google Cloud Console Configuration
1. Access the [Google Cloud Console](https://console.cloud.google.com/).
2. Select your Vibe On cloud project.
3. Go to **APIs & Services > Credentials**.
4. Select **Create Credentials > OAuth client ID**.
5. Choose **Android** as the application type.
6. Input the **Package Name**: `com.wenodh.vibeon`.
7. Paste the **SHA-1 certificate fingerprint**.
8. Repeat for both debug and release certificate fingerprints.

#### 3. Supabase Dashboard Configuration
1. Open your project on the [Supabase Dashboard](https://supabase.com/).
2. Go to **Authentication > Providers > Google** and ensure Google Auth is active.
3. Under **Authentication > Settings > Redirect URLs**, register the Android redirect deep link scheme:
   ```text
   com.wenodh.vibeon://auth/callback
   ```

#### 4. Native App Deep Link Handling
Deep linking rules are configured inside `android/app/src/main/AndroidManifest.xml`:
```xml
<intent-filter>
    <action android:name="android.intent.action.VIEW" />
    <category android:name="android.intent.category.DEFAULT" />
    <category android:name="android.intent.category.BROWSABLE" />
    <data android:scheme="com.wenodh.vibeon" />
</intent-filter>
```

---

## 🗂️ Project Structure

The codebase directory layout is structured as follows:

### 6. Portable Music Library Import & Export Architecture

Vibe On implements a modular file-based portability architecture located under `src/lib/portability/`:

```
src/lib/portability/
├── parsers/        # JSON (v1 schema), CSV (RFC 4180), TXT, M3U/M3U8 parsers
├── exporters/      # JSON, CSV (with UTF-8 BOM), TXT, M3U/M3U8 exporters
├── matching.ts     # 4-tier track matching engine (Provider ID -> ISRC -> Title+Artist -> Duration tiebreaker)
├── orchestrator.ts # Bounded-batch import execution, progress tracking, Supabase/Dexie/Redux sync
├── schema.ts       # Versioned schema definitions and validation helpers
└── types.ts        # PortableTrack, ImportPreviewResult, ImportOptions, ImportSummary
```

* **Supported Formats**: Full round-trip support for JSON (`vibeon-library` v1 format), CSV (RFC 4180 escaped with UTF-8 BOM), TXT, and M3U/M3U8 (with `#EXTM3U` and `#EXTINF` header tags).
* **Non-Destructive Merge Pipeline**: Destructive Replace mode is explicitly disabled across both UI and orchestrator layers due to un-transacted remote delete risks. Imports perform non-destructive merges into Redux and Supabase in bounded chunks (batch size: 25-50 tracks) with `{ onConflict: 'user_id,song_id' }` upsert clauses.
* **Metadata Preservation**: When importing, existing richer remote/local song metadata is preserved over incomplete imported track objects (such as stub records containing only an ID).
* **Retry Safety & Idempotency**: Re-running imports or retrying after network interruptions is fully idempotent and will not create duplicate favorites or playlist entries.
* **UI Integration**: `ImportExportModal.tsx` provides live preview, catalog match statistics, manual track search resolution, progress bars, and execution error summaries accessible from both `SettingsDrawer.tsx` and `Library.tsx`.

```text
├── android/                    # Capacitor Native Android Android Studio Project
├── assets/                     # Native Splash Screens & Launcher Icons
├── docs/                       # Official Guides & Audit Reports
│   ├── audits/                 # Current Performance Audits
│   ├── USER_GUIDE.md           # End-User Guide
│   └── DEVELOPER_GUIDE.md      # Developer Technical Reference (This File)
├── public/                     # Static Client Resources & PWA Icons
├── src/                        # React Application Source
│   ├── components/             # Reusable UI Elements, Overlays, Modals
│   │   ├── globe/              # SongGlobe WebGL components
│   │   └── toast/              # Custom floating toast notifications
│   ├── constants/              # Fixed configuration maps (Equalizer presets)
│   ├── features/               # Redux State Management Slices
│   │   ├── auth/               # User session actions & slices
│   │   ├── library/            # Saved songs, local playlists, sync thunks
│   │   ├── musicplayer/        # Dual-buffer playback state & queue logic
│   │   ├── session/            # Group Session parameters & real-time reactions
│   │   └── ui/                 # Dynamic theme, modals, drawer controls
│   ├── hooks/                  # React Hooks (useSession, useFetchDetails)
│   ├── lib/                    # Portability, Supabase, Logger adapters
│   │   └── portability/        # Import/Export parsers, exporters, matching engine
│   ├── pages/                  # Top-level Router Page components
│   ├── types/                  # TypeScript interface definitions (music.ts)
│   ├── utils/                  # Utility helpers (IndexedDB db.ts, lyrics parser)
│   ├── App.tsx                 # App Router, Layout containers, Lifecycle boots
│   ├── main.tsx                # Client Entrypoint (Hydrates Redux store & Dom)
│   ├── persistConfig.ts        # Redux Persist storage schema mappings
│   └── store.ts                # Primary Redux Store setup
├── AGENTS.md                   # AI Coding Agent Instructions
├── package.json                # Project dependencies and script runner hooks
├── tailwind.config.js          # Tailwind CSS style utilities
└── vite.config.ts              # Vite bundling, PWA caching, and compile tasks
```

---

## 🗄️ Redux & State Management

Application state is synchronized globally across the following Redux Toolkit slices under `/src/features`:

* **`auth`**: Handles OAuth access tokens, session details, and account profiles.
* **`musicPlayer`**: Coordinates current tracks, playback queues, volume multipliers, gapless caching, repeat types, shuffling, search suggestions, and active visualizer themes.
* **`library`**: Handles personal playlists and saved favorite catalogs. Synchronizes favorite operations directly with Supabase remote collections.
* **`session`**: Tracks real-time active users in the Group Session room, Host controls, and real-time floating emojis.
* **`ui`**: Stores modal visibility states (playlist addition, equalizer modal), active OLED modes, and current dynamic album accent colors.

**Persistence**: Configured via `redux-persist` (in `src/persistConfig.ts`). Sensitive user options, playlist structures, and custom equalizer maps are stored in local storage and rehydrated during app boots.

---

## ⚡ Performance & Responsiveness Guidelines

### 1. Request Cancellation & Debouncing
* **Search Debouncing**: The Search query bar input features a stable 300ms debouncing window implemented using stable React refs (`useMemo` combined with callbacks) inside `Navbar.tsx`.
* **Concurrences & Aborts**: All heavy API fetching routines utilize `AbortController` cancellation tokens. When filters (such as languages) are modified, or the user navigates away, the active requests are aborted via `.abort()` and outstanding state lists are cleared. Aborted requests must be caught silently without emitting trace logs.

### 2. Viewport Spacing & Responsiveness
* **Narrow Screens (320px–390px)**: Elements inside `BottomBar.tsx` dynamically scale padding and font-sizes to prevent cluttering. `MobileNowPlaying.tsx` leverages responsive height adjustments to comfortably position sliders, visualizer grids, and track text on shorter devices (like the iPhone SE).
* **Render Throttling**: Complex components like `FloatingEmoji` are memoized, and their visual position updates are calculated outside standard layout loops to prevent continuous reflow operations.

### 3. Canvas WebGL & Animation Optimization
* **Physics-based Animations**: Visualizers run calculation updates bounded directly inside the standard animation frames (`requestAnimationFrame`). Style variables are set using absolute properties to prevent layout recalculation storms.

---

## 🧪 Testing & Validation Workflows

To maintain extreme stability and avoid regressions, always run the following pre-flight check processes:

### Type Checking
```bash
npm run typecheck
```

### Code Style Linting
```bash
npm run lint
```

### Production Bundling
Ensure the compilation assets generate optimized bundles successfully:
```bash
npm run build
```

---

## 🛠️ Development Workflows & Troubleshooting

### Adding a New Provider / Media Type (Planned Guideline)
When modularizing providers under the planned future `AudioSDK`:
1. Implement the generic `ProviderAdapter` class.
2. Define a type-safe parser matching the target media (Music, Podcast, Audiobook, or Live Radio) to the canonical `MediaItem` schema.
3. Register the new class inside the centralized `ProviderRegistry`.

### Offline Song Loading Not Working
* Verify if browser IndexedDB quotas are exhausted.
* Check if the client environment supports database instances by querying `indexedDB` existence.
* Run statistical calculation tests via `getDownloadStorageInfo()`.

### OAuth Deep Link Redirect Failures on Device
* Ensure your SHA-1 debug key matches the credentials configured inside Google Console.
* Confirm that `com.wenodh.vibeon://login` is registered inside Supabase's Redirect URI panel.

---

## ☁️ Settings Persistence & Cloud Sync

### 1. Settings Synchronization Architecture
Vibe On synchronizes user settings and preferences across devices using Supabase and a local-first design pattern.
* **Sync Trigger**: Whenever a synced preference is changed in Redux, a Redux listener middleware (`settingsListener` in `src/store.ts`) dispatches an update action to update a local `settingsUpdatedAt` timestamp, debounces for 1000ms, and calls `uploadSettings` to upload the settings JSON object to the `user_settings` Supabase table.
* **Synchronized Preferences**:
  * **Language**: State is stored in the `language` slice.
  * **Theme & Personalization**: Accent color, dark mode toggle, OLED mode toggle, font style. State is stored in the `ui` slice.
  * **Playback & Audio**: Playback quality, Equalizer (enabled/disabled status, custom bands, selected preset), gapless playback, crossfade duration, song radio toggle, visualizer style, repeat mode, shuffle toggle, download settings (download over Wi-Fi only). State is stored in the `musicPlayer` slice.

### 2. Local-Only Preferences
To maintain device-specific usability, certain settings are intentionally kept local/device-specific:
* **`sleepTimer`**: Countdowns are specific to the physical device.
* **Active Navigation & Drawer States**: `isSettingsOpen`, `isQueueOpen`, `isEqualizerOpen`, `isLyricsOpen`, `isPlayerExpanded`, `isSessionModalOpen`, `playlistModal.isOpen`, and active screen route are temporary local screen states.
* **Playback Progress (`currentTime`)**: Active track position is specific to the current device's audio state.

### 3. Listening History Synchronization (Recently Played)
Listening history is treated as a core database domain table rather than a standard user setting.
* **Database Table**: `listening_history` stores songs played by authenticated users with a `played_at` timestamp.
* **Synchronization**: An auto-sync `historyListener` middleware in `src/store.ts` automatically dispatches `uploadHistoryCloud` when `playMusic` is executed.
* **Library Sync**: During manual/automatic library syncs (`syncLibrary` in `libraryActions.ts`), cloud and local history lists are deterministically merged and deduplicated, displaying the latest 20 items. Local history remains cached via Redux Persist for instant app startup. On logout, local history cache is explicitly wiped out.

### 4. Deterministic Conflict Resolution
To handle offline edits without losing user progress:
* Every settings payload is stamped with a local Unix milliseconds timestamp `updatedAt`.
* When fetching settings from Supabase, the app compares the local `settingsUpdatedAt` timestamp with the cloud `settings.updatedAt` timestamp:
  * If **local is newer**, the app preserves local changes and dispatches `uploadSettings` to update the cloud.
  * If **cloud is newer**, the app applies the cloud settings and updates the local timestamp.
  * If **timestamps are equal**, no write operations occur, preventing infinite sync loops.
* **Multi-user isolation**: On `signOut`, the local settings timestamp is explicitly reset to `0` to prevent settings leaking or overwriting settings of other accounts when they log in on the same device.
* **Automatic Sync on Reconnect**: App registers an `online` window event listener that triggers a silent library and settings synchronization when connection is restored.

### 5. Supabase Schema Definitions & RLS Policies
```sql
-- 1. User Settings Table
CREATE TABLE IF NOT EXISTS public.user_settings (
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
    settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own settings" ON public.user_settings
    FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert their own settings" ON public.user_settings
    FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update their own settings" ON public.user_settings
    FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can delete their own settings" ON public.user_settings
    FOR DELETE USING (auth.uid() = user_id);

-- 2. Listening History Table
CREATE TABLE IF NOT EXISTS public.listening_history (
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    song_id TEXT NOT NULL,
    song_data JSONB NOT NULL,
    played_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    PRIMARY KEY (user_id, song_id)
);

ALTER TABLE public.listening_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own history" ON public.listening_history
    FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert their own history" ON public.listening_history
    FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update their own history" ON public.listening_history
    FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can delete their own history" ON public.listening_history
    FOR DELETE USING (auth.uid() = user_id);
```

---

## 👥 Phase 2: Complete Social Layer Architecture

Vibe On Phase 2 establishes a complete social music experience across profiles, friends discovery, listening activity, WebRTC calling, and social notifications.

### 1. Database Schema & RLS Security (`docs/supabase_social_schema.sql`)
* **`profiles`**: Stores user profiles with strict uniqueness on `username` (case-insensitive via lower-case unique index), display name, avatar, bio, and privacy settings (`is_private`, `share_activity`, `show_online`, `allow_discovery`). RLS enforces that profiles are discoverable only when `allow_discovery = true`, or when users are mutual friends.
* **Privacy Policy (`/privacy` & `PrivacyPolicy.tsx`)**: Rendered at route `/privacy` wrapped in `PageWrapper` and accessible via `handleViewPolicy` in `SettingsDrawer.tsx`. Features header back navigation supporting browser/app history with safe fallback to `/`.
* **`friendships`**: Implements a canonical unordered pair constraint (`canonical_pair_order CHECK (user_id_1 < user_id_2)`) to strictly prevent reverse-direction duplicate rows, while tracking `requester_id` and `recipient_id`. Supports `pending`, `accepted`, and `blocked` states.
* **`social_notifications`**: Stores cloud notifications for incoming friend requests, accepted requests, and missed calls with read/unread tracking.
* **Transition RPC Functions**: Secure transitions (`send_friend_request`, `respond_friend_request`, `cancel_friend_request`, `remove_friend`, `block_user`, `unblock_user`) use explicit `SECURITY DEFINER` and fixed safe search paths (`SET search_path = public, auth`).

### 2. Presence & Ephemeral Activity
* Online status and currently playing songs are broadcasted purely through Supabase Realtime Presence (`social:presence`).
* **Zero Seek Writes**: The app never writes playback seek positions or rapid playback events to PostgreSQL, preserving database performance and user battery life.
* **Privacy Controls**: Users can toggle `show_online` and `share_activity` in their profile. Private profiles hide activity from non-friends and blocked users.

### 3. Guest & Authenticated Coexistence
* Guests use local user codes (`anon-xxxxxxx`) and IndexedDB (`vibeon_friends`).
* Guests retain full access to local contacts, local call history, and P2P communication.
* When guests authenticate, `migrateGuestData` provides a safe migration path that imports valid contacts without corrupting or duplicating records.


### 6. Sync and Notification Failure Semantics
* `uploadSettings` and `fetchSettings` now reject their async thunks when Supabase operations fail. Callers must inspect the thunk result or use `.unwrap()` when a dependent operation must wait for success; do not treat a rejected sync as successful.
* The `send-push-notification` Supabase Edge Function is intentionally fail-closed and returns HTTP `501 not_implemented` until authenticated sender/recipient authorization, subscription lookup, actual Web Push delivery, and idempotency are implemented. It must not report a notification as delivered when no transport has run. In-app notifications remain the fallback.
* Download attempts have a bounded 120-second timeout. Timed-out attempts enter the existing bounded retry policy; user cancellation remains distinct from a timeout.


## Phase 4 — Runtime observability and storage resilience
- Diagnostic entries are recursively sanitized before persistence, including nested credential and personal-identifier fields, JWTs, bearer values, and sensitive URL query parameters.
- Diagnostic history is bounded to 500 entries, seven days, and approximately 250 KB to reduce localStorage pressure. Errors remain available for support; verbose/playback traces remain user-controlled.
- Downloads consult the browser storage estimate when a response provides a content length and fail early with an actionable message when remaining quota is insufficient. This preflight failure is permanent for that attempt and is not retried; browsers without estimates continue with IndexedDB quota enforcement.
- Push delivery remains unavailable until VAPID/FCM credentials, authenticated subscription storage, and provider delivery are configured; the API must not report false delivery success.

## 🎧 Recommendations & Home Discovery

The current Home discovery UI is implemented in `src/components/HomeRecommendationSections.tsx` and mounted by `MainSection.tsx`. It reuses the existing feed requests and `Slider` component; it does not add a new route or recommendation backend.

### Current implementation

* **Daily Mix** (`DailyMix.tsx`): requests suggestions for up to three recent tracks, deduplicates provider IDs, filters the latest 20 recently played tracks and ranks candidates by the number of seed responses that contain them. Ties retain provider order; the old random shuffle has been removed.
* **Discover Weekly**: presents the latest-song feed, falling back to trending songs, excluding tracks in recent history.
* **Because You Like**: matches primary artist names from recent history against the existing latest and trending feeds. This is a conservative metadata heuristic, not audio similarity.
* **Your Vibe Right Now**: reuses existing Chill, Meditation and Workout playlist feeds, falling back to the top-playlists feed when mood feeds are disabled or empty.
* **Player Song Radio**: existing per-song suggestions, one-hour Redux cache and automatic queue replenishment remain unchanged.

The new sections are conditional: no empty section is rendered when a feed has no usable items. The current release also records minimal listening sessions locally. Guest events stay local; only events created while signed in are eligible for authenticated cloud sync. The sync service batches idempotent writes to `public.listening_events`, enforces owner-scoped RLS, and never retroactively uploads guest events. This is event infrastructure only—not yet a cloud taste profile or ML recommendation engine.

### Design constraints

* Keep recommendation requests cancellable and non-blocking; playback must not depend on recommendation availability.
* Preserve `musicApiService` fallback, stale-cache and request-deduplication behaviour.
* Do not assume provider responses contain genre, mood or audio-feature metadata.
* Keep guest and authenticated profiles isolated. `listeningEventStore.ts` stamps the active account at event creation; `listeningEventSyncService.ts` uploads only matching account-owned events and marks successful batches locally. The `listening_events` table uses `(user_id, event_id)` as its idempotency key and RLS binds every row to `auth.uid()`.
* Sync is best-effort and non-blocking. It retries at app startup, sign-in and network reconnect; sign-out or account switching stops the previous account's queued batches. Apply `supabase/migrations/20261223000000_authenticated_listening_events.sql` before expecting cloud sync to succeed.
* Keep light-theme secondary text at accessible contrast. Prefer paired classes such as `text-gray-600 dark:text-gray-400`; reserve `text-white` for dark image overlays, dark surfaces and coloured controls. The global light-theme muted-text rule intentionally preserves muted text inside known dark player surfaces.
* Separate candidate generation, ranking and diversity as the system evolves; do not couple recommendation UI to the audio engine.

See [RECOMMENDATIONS.md](./RECOMMENDATIONS.md) for the current behaviour, privacy boundaries, planned rollout and engineering acceptance criteria.


## Recommendation taste profile

The local `recommendationTasteService.ts` derives a lightweight artist-affinity profile from IndexedDB listening sessions and favourite interactions. It uses recency decay, completion, replay and early-skip signals, and exposes a confidence score based on evidence volume and distinct tracks. Low-confidence profiles preserve provider ordering. Daily Mix and Player Song Radio use the same ranking helper; radio auto-queued tracks are attributed as `radio` / `autoplay`, while manual queue navigation remains intentional. The taste profile is computed locally and is not a new Supabase profile table or an ML dependency.

## CI trigger policy

Automatic GitHub Actions workflows run only as a result of changes merged/pushed to `main`; pull requests and feature-branch pushes do not run pipelines. After each push to `main`, the app-version workflow increments the patch version and Android `versionCode`, updates `package.json` and `package-lock.json`, and creates a bot commit marked `[app-version-bump]`. Quality Checks, Android debug build and Calling E2E run on that version-bump commit so the generated artifacts contain the new About-screen version. The version-bump workflow ignores its own bot commit to prevent loops. Android and Calling E2E retain manual `workflow_dispatch` for intentional checks; signed release builds remain manually requested.


### Home light/dark theme contrast contract

- Every Home page state (feed, loading, offline and feed-error) is wrapped in `.home-content`, which inherits semantic foreground tokens rather than relying on the browser's default text color.
- Home light mode uses primary `#0f172a`, secondary `#475569` and muted `#64748b` on the light surface. Dark mode switches the same tokens to light foregrounds.
- Legacy gray/slate/zinc/neutral muted-text utilities are normalized inside Home in light mode. Ordinary white paragraph/heading/span copy is also corrected; white remains valid for buttons, colored controls and image overlays.
- Intentional dark promotional surfaces (currently the Arcade gradient) explicitly retain a light foreground.
- When adding Home copy, prefer paired semantic classes (for example, `text-slate-900 dark:text-slate-100` and `text-slate-600 dark:text-slate-400`). Do not rely on a fixed `text-white` or low-contrast gray utility for ordinary text.
- The regression test `src/components/homeLightThemeContrast.test.ts` checks the Home theme contract and verifies its light foreground tokens meet WCAG AA contrast against the Home light surface.

### Offline Library sorting and mobile downloads

- Always normalize optional provider metadata before text comparison. Use `compareLibraryText` rather than calling `localeCompare` directly on track names or artist fields.
- The expanded mobile player's More menu queues the current song with `downloadManager.enqueueSong(currentSong, preferredQuality)`. This persists audio and metadata to IndexedDB and updates the Library download state.
- Keep duplicate/download-queue feedback visible and do not fall back to an ephemeral anchor download for offline playback.


### Context-based Explorer playback queues

- Use the central `playFromContext` reducer when a user intentionally starts a song from Search, Explore, an artist, an album or a playlist.
- Replace the old queue with the selected song followed by the remaining tracks in the source collection's order. Do not include tracks before the selected item.
- Do not dispatch `setSongs` merely because a collection page was opened; browsing must not replace the active queue.
- Keep the selected track's resolved media data while retaining the source collection's following tracks for automatic continuation.


### Search filter persistence

- Keep the selected Search category (All, Songs, Albums, Artists or Playlists) when the query changes; typing a new query must not silently switch the user back to All.
- Reset pagination, exhaustion and in-flight load-more state for each new query, but do not reset the category selection.
- Keep all category tabs visible, including categories with zero matches, so users can switch filters consistently between searches.
- Show a category-specific empty state when the selected filter has no matches.


## Music API provider failure classification and fallback

```text
Provider request
  ├─ Valid supported payload → normalize, cache and reset that provider's failure counter
  ├─ HTTP 2xx with unsupported payload → classify as invalid response, do not retry or trip network breaker, try alternate provider
  ├─ Network / timeout / retryable 5xx → bounded retry, then count provider failure and try alternate provider
  ├─ HTTP 429 → respect Retry-After when practical; do not wait excessively in an interactive request
  ├─ Non-retryable 4xx → do not retry or count as provider instability
  └─ Cancellation → stop immediately without counting a provider failure

Try the configured providers in priority order: primary, then secondary. Skip any provider whose circuit breaker is cooling down. If no provider supplies a valid response, serve stale cached data when available; otherwise surface the last provider error. A malformed HTTP-success response is counted in `invalidProviderResponses`, is not retried against the same host, and does not increment the network circuit breaker. The final warning explicitly says when no providers remain.
```

Malformed payloads are tracked separately through the `invalidProviderResponses` metric. Each rejected response emits a structured, value-free diagnostic containing provider, endpoint path (query values removed), HTTP status, content type, body type, top-level/nested keys, known collection lengths, approximate payload size, next provider, and attempt number. The thrown `InvalidProviderPayloadError` message also carries a compact structural summary so the search UI's existing error logger can retain useful context. Never log raw provider bodies, song titles, search terms, tokens, or arbitrary field values. These diagnostics are intended to distinguish HTML/proxy pages, changed envelopes, empty collections and unexpected schema changes without exposing user searches. They are not network failures and must never increment the provider circuit-breaker counter. Keep response validation strict: do not cache or normalize arbitrary non-empty objects as successful music results. The primary global-search endpoint uses a supported grouped schema: `data.topQuery.results`, `data.songs.results`, `data.albums.results`, `data.artists.results` and `data.playlists.results`. Validate these nested category result arrays explicitly and preserve the original response envelope for the search UI. Regression coverage lives in `src/services/musicApiService.test.ts`.


## Visualizer performance and compatibility

- New player state defaults to `visualizerStyle: 'none'`; an existing persisted visualizer choice is preserved by Redux Persist.
- `None` does not start analyser reads or a render loop, and does not initialize Web Audio solely for visualization. If the equalizer is enabled, Web Audio may still initialize because the equalizer requires it.
- The existing Bars style is the lightweight option and is throttled to approximately 15 rendered updates per second. Other visual styles are opt-in and target approximately 30 rendered updates per second.
- Visualizer drawing pauses while the document is backgrounded and resumes when it becomes visible. Playback is not paused or modified by visualizer lifecycle changes.
- Native Android Media3 playback does not currently expose its audio session to this Web Audio canvas visualizer. Native Android Visualizer API integration and device-specific performance adaptation remain separate follow-up work; do not describe the current change as native visualizer support.


### Offline Library performance

- IndexedDB schema v2 keeps the full offline playback records in `songs` and a lightweight `songLibrary` store for Library rendering. The lightweight records retain song metadata and artwork but omit the potentially large audio blob.
- Existing v1 downloads are backfilled into `songLibrary` during the version upgrade; existing audio records remain untouched.
- Library loads lightweight metadata only on the first Offline visit and reuses artwork object URLs while switching tabs. It refreshes the cache when the Redux downloaded-ID list changes and revokes replaced URLs or all remaining URLs on unmount.
- Full offline records (including audio blobs) are read only when the user starts offline playback. Download and delete operations update both stores transactionally.
- Large Favorites and Offline collections no longer run per-card Framer Motion layout/entrance animations during tab mounts. This reduces mount/layout work; it does not implement list virtualization.


- Offline Library loading feedback: the first Offline visit shows a centered content-area spinner and “Loading downloads…” until metadata is ready. Cache refreshes keep the existing list visible and show a small non-blocking “Updating downloads…” indicator. Cached tab switches do not show a loader.
