# Android media playback and calling device test matrix

> [!IMPORTANT]
> **Validation boundary:** a successful Android build or browser test does not replace physical-device testing. Record device model, Android version, app build/commit, network, expected result, actual result and evidence for every scenario. See [Engineering Roadmap](ROADMAP.md).


Run these checks on physical devices before releasing a playback/calling reliability change. Browser emulation and a successful Gradle build do not validate Android audio focus, notification, Bluetooth routing, or OEM background restrictions.

## Playback matrix

| Scenario | Expected result | Record |
|---|---|---|
| Start a playlist, lock screen and let the current song finish | Native Media3 queue automatically starts the next track without reopening the app; notification stays current | Device / Android version / result |
| Minimize app and let a song finish | Next track starts while the app is backgrounded | |
| Use notification/headset Next and Previous | Native queue changes tracks without requiring the WebView to run | |
| Enable Shuffle and Repeat One / Repeat All | Native queue follows the selected repeat/shuffle mode | |
| Switch between 3 apps while music plays | Playback continues without restarting the track | |
| Open Vibe On in a second browser tab (web) | Only one tab plays audio | Browser / result |
| Receive a cellular call while music plays | Music pauses or ducks according to Android focus; no stuck silent-playing UI | |
| End cellular call | Music resumes only when Android reports a transient focus gain and the user had not manually paused | |
| Disconnect Bluetooth headphones | Music pauses; it must not unexpectedly jump to speaker | |
| Reconnect Bluetooth headphones | Playback remains paused until expected user/system action | |
| Toggle speaker/earpiece during a call | Audio routes to selected device; music focus is not abandoned | |
| Temporarily disable network during a stream | Useful error/recovery behavior; no infinite retry loop | |
| Play a downloaded song in airplane mode | Offline audio plays from local storage | |
| Reopen after Activity/WebView recreation while Media3 is playing | Reuse the same native media item and position; do not reset ExoPlayer | |
| Rapidly skip tracks while lock-screen events are arriving | Events from the previous media ID must not pause, resume, or advance the new track | |
| Reopen after Android process death | Confirm documented behavior; do not claim recovery unless native session and app state are restored | |
| Force-stop the app | Document that active WebView playback/calls end; no false promise of recovery | |

## Native Android playback backend

Android app playback is now routed through AndroidX Media3:

- `VibeOnPlaybackService` owns ExoPlayer and a MediaSessionService. The WebView sends commands through the Capacitor `VibeOnPlayback` bridge; the decoder and media session live in the Android service.
- Media3 owns Android media audio focus, noisy-route handling, playback notification, lock-screen play/pause/seek, playback speed, and output volume.
- HLS playback is enabled. Offline IndexedDB Blob tracks are transferred to an app-cache file before ExoPlayer loads them.
- Web builds continue to use the existing dual HTMLAudio/Web Audio engine.

**Native queue behavior:** Media3 owns the Android playback queue and performs automatic next-track transitions while the app is locked or minimized. Notification/headset queue navigation and repeat/shuffle are handled natively; React/Redux is reconciled from native track transitions when the WebView is active. This background auto-next behavior has been reported working by the app owner on a physical device. Continue running the full matrix across Android versions and OEM battery policies before a broad release.

**Known native parity work still outstanding:** Web Audio equalizer, software volume boost, live waveform visualizer, and gapless preloading/crossfade are not yet at web-engine parity. Do not imply these capabilities are implemented natively.

## Release candidate

- App version: **1.0.8**
- Android `versionCode`: **12**
- Application ID: `com.wenodh.vibeon`
- Install and test the exact signed AAB/APK candidate generated for the release tag; record its commit SHA with the evidence.

## Device coverage

- At least one Android 12/13 device and one Android 14/15/16 device.
- Include one device with aggressive OEM battery management if available.
- Test Bluetooth earbuds and built-in speaker/earpiece.
- Repeat with battery saver enabled and with the app backgrounded for several minutes.

## Evidence to capture

Record device model, Android version, app build, steps, expected/actual result, and a short screen recording for failures. Do not treat an emulator pass as a physical-device pass.


## 🧪 Validation flow

```mermaid
flowchart TD
  A[Install exact candidate build] --> B[Record device and OS details]
  B --> C[Run playback scenarios]
  C --> D[Run calling and audio-route scenarios]
  D --> E[Capture logs and observed behavior]
  E --> F{All expected results met?}
  F -->|Yes| G[Record device validation as passed]
  F -->|No| H[Create reproducible defect and retest]
```
