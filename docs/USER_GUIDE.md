# Vibe On — User Guide 🎧

> [!NOTE]
> This guide describes user-facing workflows. Availability can vary by platform and release; consult in-app behavior and the [Engineering Roadmap](ROADMAP.md) for known web/Android differences.


Welcome to **Vibe On**, a premium, high-fidelity music experience designed for discovery and immersive listening. This guide explains how to use the application and make the absolute most of its premium features.

---

## ✨ Available Core Features

### 1. 3D Music Discovery
Navigate to the **Explore** page to discover new tracks using an interactive, gesture-driven card stack:
* **Swipe Right**: Play the current track immediately and add it to your queue.
* **Swipe Left**: Skip the current recommendation and show the next card.
* **Double Click Artwork**: Fast-seek forwards or backwards by double-clicking the left or right side of the cover image.

### 2. Apple Music-Style Synced Lyrics
Experience lyrics like never before:
* Tap the **Lyrics icon** on the player overlay while playing a song.
* Highly animated lyrics will scroll dynamically in time with the music.
* Tap any line of the lyrics to immediately skip playback to that specific part of the song.

### 3. Pro 10-Band Equalizer
Customize your sound to match your acoustic gear:
* Access the Equalizer from the player options menu.
* Activate/Deactivate the equalizer or choose from custom, pro-grade presets (e.g., Bass Boost, Acoustic, Rock, Classical).
* Fine-tune specific frequency sliders from 32 Hz up to 16 kHz to craft your own custom sound signature.

### 4. Real-Time Group Sessions & Listening Parties
Listen to music in sync with friends, no matter where they are:
* **Create a Room**: Open the Group Session menu to start a session. Customize your Party Name and choose between Public or Private visibility.
* **Discover Parties**: Browse and join live public listening sessions directly from the "Discover Parties" tab with one tap.
* **Join via Code**: Enter a 6-character room code to connect to a friend's private session.
* **Synchronized Playback**: The Host manages track selection, playback state (Play/Pause), and seeking; all changes are updated instantly on guests' devices.
* **Now Playing Banner**: See live album artwork and animated equalizers showing exactly what is playing.
* **Switchable Chat & Voice**: Switch between live ephemeral room chat and participant list with WebRTC voice call status.
* **Floating Reactions**: Send real-time emojis (thumbs up, heart, fire, etc.) that float up on everyone's screen simultaneously with sender names.
* **Mobile Fullscreen**: On mobile devices, listening parties render as an immersive, edge-to-edge full-screen interface with adaptive light and dark theme contrast.

### 4.1 Social Hub & Direct Friends Communication
Experience a complete social layer inside Vibe On via the Friends Hub:
* **Top Tab Navigation**: Easily switch between **Chats**, **Calls**, **Discover**, and **Activity**.
* **Call History**: Track incoming, outgoing, and missed voice/video calls with duration, outcomes, one-tap callback, individual record deletion, and clear-all controls. Call history is stored on this device.
* **Chat History Controls**: Delete individual messages or clear an entire conversation from this device. These actions do not remove messages from the other participant's device.
* **Discover Friends**: Search for friends by username or display name, manage incoming and outgoing friend requests, and preview profiles.
* **Live Listening Activity**: See what your friends are currently listening to with live equalizer animations, and jump straight into their tracks with one tap while preserving your queue.
* **Friend Profiles**: View friends' custom bios, avatars, and favorite tracks while respecting private profile settings.
* **Social Notifications**: Bell icon with live unread badge count for friend requests and missed calls.
* **Direct P2P Voice & Video Calling**: WebRTC-powered voice and video calls with camera flip, mute, speaker toggles, and Android back button minimization.
* **Call Waiting**: One additional caller can wait while you're on a call. Finish the active call to receive the waiting call; additional simultaneous callers are shown as busy.
* **Connection Recovery & Quality**: Calls attempt ICE recovery after network changes and app resume. The call screen shows live connection quality, including latency when available.
* **Android Background Calls**: Incoming calls can show lock-screen notifications with Answer/Decline actions; active calls use an ongoing notification with mute/end actions, a foreground service, and a partial wake lock. Incoming-call notifications require Vibe On's process and Realtime connection to still be alive; a force-stopped app cannot receive a new call notification. Android may still terminate active calls if the operating system kills the app process or the app is force-stopped; keep Vibe On updated and grant microphone/camera permissions.

### 5. High-Fidelity Audio Visualizers
Bring your music to life visually with five custom canvas-based visualizers:
* Choose between **Bars**, **Waveform**, **Particles**, **Circular**, and **Pixel** grid visualizers.
* Access and switch modes instantly from the player menu to match your current music vibe.

### 6. Portable Music Library Import & Export
Take full ownership of your music collection with complete cross-platform portability:
* **Backup & Restore**: Export your complete Vibe On library (favorites and playlists) as a versioned JSON backup (`vibeon-library` v1) and safely restore or merge it anytime without losing track metadata.
* **Format Conversions**: Export playlists or favorites as RFC 4180 CSV spreadsheet files (with full Unicode/Telugu support and UTF-8 BOM), M3U/M3U8 player playlists (with `#EXTM3U` and `#EXTINF` metadata tags), or plain text track lists.
* **Import External Playlists**: Import files from JSON, CSV, TXT, or M3U/M3U8 formats.
* **Non-Destructive Merge Mode**: All imports default to non-destructive Merge mode, appending new items and preserving your existing library and richer cloud metadata. (Destructive Replace mode is explicitly disabled for user data safety).
* **Track Matching & Resolution**: Preview parsed tracks before importing with automated catalog matching, inline manual search resolution for ambiguous items, unresolved track tracking, and progress indicators.
* **Safe Retry & Idempotency**: Interrupted or repeated imports can be safely retried without creating duplicate favorites or corrupting existing playlists.
* **Access Points**: Open the Import & Export tool directly from the Settings Drawer or via the action toolbar on your Library page.

---

## 🎨 Interface Personalization & Modern Design

### Modernized Glassmorphism & Cyber Themes
Vibe On features an upgraded glassmorphism design system built with fluid glass panels, modern **Plus Jakarta Sans** and **Outfit** typography, dynamic album artwork reactive ambient lighting, and vibrant Cyber accent color palettes (Electric Violet, Cyber Cyan, Neon Emerald, Sunset Rose, Amber).

### Dynamic Themes
Vibe On utilizes a state-of-the-art **Dynamic Theme Engine**. The primary interface accents and background gradients automatically adapt to match the color palette of the current track's album art.

### OLED Dark Mode
Save battery and reduce eye strain on OLED screens by enabling **OLED Mode** in your settings. This switches background layouts to deep, pure black while keeping clean dynamic accents.

---

## 💾 Offline Downloads & Cloud Sync

### Caching and Downloads
Enjoy your music without worrying about cell coverage or data caps:
* Tap **Download Song** in the options menu to save a track offline.
* Saved tracks (both audio and artwork images) are cached locally using IndexedDB and remain accessible in your Library when offline.
* **Parallel Downloads**: Choose how many songs can download simultaneously (1, 2, 3, 5, 10, 30, 60, or 100 parallel downloads) in the Settings Drawer or Download Manager modal.

### Cloud Library Sync
By signing in with your **Google Account**, your settings, favorite songs, and custom playlists are backed up securely using Supabase and synced automatically across all your devices.

---

## 🛡️ Privacy Policy & Data Protection

Transparency and user privacy are foundational to Vibe On:
* **Viewing the Privacy Policy**: You can view the full Privacy Policy and Terms at any time by navigating to `/privacy`, clicking **"View Policy →"** under the **About** section in the Settings Drawer, or tapping the Privacy Policy link under **Privacy & Calling**.
* **Zero Plaintext Transmission**: Direct 1-on-1 friend chat messages remain strictly encrypted (E2EE) and local in IndexedDB; they are never stored on public database tables.
* **IP Protection**: Enable "Protect IP Address in Calls" in Settings to relay WebRTC voice/video calls through TURN servers, concealing your device's direct IP address from peers.
* **Back Navigation**: On the `/privacy` page, tap the **Back** button to return cleanly to your previous screen or Home.

---

## 🔮 Future Feature Roadmap

To ensure transparency, the following features are actively planned and currently in development:
* **Podcasts**: Structured episode playlists, play speed controllers, and subscription feeds.
* **Audiobooks**: Playback bookmark tracking, custom section sleep timers, and LibriVox catalog integrations.
* **Live Radio**: Directory of international streaming stations with tag filters.
* **Social Sharing**: Public profiles, user activity feeds, and shared collaborative playlists.

---

## ❓ Troubleshooting Common Issues

**The audio is stuttering or failing to load.**
* Try adjusting your **Preferred Quality** in the Settings menu (e.g., switching from 320kbps to 160kbps or lower for slower internet connections).
* If offline, verify that the song has been fully downloaded and exists in your Library under the Offline section.

**Google Sign-In is not redirecting back to the app on Android.**
* Ensure that you have registered your SHA-1 key in both Google Cloud Console and the Supabase settings dashboard.
* Verify your device is connected to the internet and matches the official app package name (`com.wenodh.vibeon`).

## 🎧 Personalised Music Discovery

The Home screen brings together music discovery based on your listening and the latest music feeds:

* **Made for You — Daily Mix**: Suggestions are gathered from your recently played tracks. Tracks that appear across multiple seed recommendations are prioritised, and very recent repeats are filtered out.
* **Discover Weekly**: A rotating selection from the latest music feed, with trending tracks used as a fallback when the latest feed is unavailable.
* **Because You Like**: When listening history is available, Home surfaces tracks from artists you've recently played.
* **Your Vibe Right Now**: Browse Chill, Meditation and Workout playlists when those feeds are enabled; otherwise Home uses the regular top-playlists feed.

Sections appear only when their source has content. New listeners can still discover fresh or trending tracks and popular playlists; artist-based suggestions become available as listening history builds.

**Player Song Radio** continues to provide track-based suggestions and can automatically replenish the queue when enabled.

> Current limitation: these are lightweight, feed- and history-based recommendations. They are not yet a cross-device machine-learned taste profile. The current Home update does not add new tracking or upload guest listening activity.
