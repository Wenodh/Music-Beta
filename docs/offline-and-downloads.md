# Vibe On — Audio Quality & Offline Experience Architecture

> [!NOTE]
> **Feature reference:** this document describes intended behavior and design details. Verify the current implementation and platform availability before treating a feature as shipped. Current status: [Engineering Roadmap](ROADMAP.md).


> **Sprint Reference**: Sprint 3.5: Audio Quality & Offline Experience
> **Status**: Production Implementation

---

## 1. Overview & Objectives

Vibe On guarantees uncompromised offline playback through browser-backed IndexedDB blob persistence (`vibeon_offline`), bounded-concurrency background downloads, and network-aware quality selection.

---

## 2. Storage Quota & Corruption Recovery

### Storage Quota Management:
- Uses `navigator.storage.estimate()` where supported to display actual device quota and application usage.
- If storage estimates are unavailable (e.g. older Android WebView builds), falls back to computing exact IndexedDB blob sizes.

### Corrupted Blob Cleaning:
- `cleanCorruptedOfflineSongs()` in `src/utils/db.ts` iterates through saved offline entries on startup/reconciliation and deletes records where `audioBlob.size === 0` or media blobs failed to persist completely.
- Preserves user cloud favorites; deleting an offline file removes only local blobs without triggering a Supabase `favorites` delete.

---

## 3. Web Audio Equalizer Preservation

- 10-band hardware-tuned biquad filters (32Hz to 16kHz) with presets (Flat, Bass Boost, Treble Boost, Vocal, Classical, Rock, Electronic, Hip Hop, Pop, Custom).
- Single AudioContext lifecycle initialized via user gesture to conform to browser autoplay restrictions.
- Dual-buffer gain routing ensures crossfades and track transitions remain unaffected by active filter gains.

## Current-track downloads on mobile

The expanded mobile player exposes **Download for offline** in its More action sheet. It queues the currently playing song through the shared `DownloadManagerService`, so audio and metadata are stored in IndexedDB and the track appears in Library → Offline. The action reports when a track is already downloaded or queued; it does not create a temporary browser-only MP3 download.

## Defensive Library sorting

Offline track metadata can be incomplete, especially when provider metadata is missing or older records are loaded. Library text sorting normalizes missing values to an empty string before calling `localeCompare`. The same comparator is used for song names and artist names in offline, favorites and playlist views so one malformed record cannot crash the Library screen.


## Context-based Explorer playback queues

Selecting a song from Search, Explore, an artist page, an album page or a playlist replaces the current queue with the selected song followed by the remaining tracks in that same collection. Tracks before the selected song are not added. The queue is built from the full currently loaded collection rather than only the visible viewport. Merely navigating between collection pages does not replace the active queue. Manually added tracks continue to use the existing add-to-queue flow.
