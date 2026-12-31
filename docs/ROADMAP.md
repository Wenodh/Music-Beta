# 🗺️ Vibe On — Engineering Roadmap

## 🎨 Expanded player light-theme support — 30 Dec 2026

<kbd>Implementation: committed to expanded-player theme branch</kbd> <kbd>Automated validation: pending</kbd>

- [x] Drive expanded-player appearance from the persisted Redux theme instead of forcing a dark surface.
- [x] Add a soft light-mode background while retaining the album-art glow and visualizer experience.
- [x] Adapt primary/secondary text, volume control, progress track, action sheets and nested Lyrics, Queue and Track Info surfaces.
- [x] Preserve the immersive dark appearance and keep OLED mode dark.
- [x] Add regression tests for Light, Dark and OLED theme selection.
- [ ] Run lint, typecheck, unit tests, web build and Android build on the updated branch.
- [ ] Verify Light/Dark/OLED switching and all nested overlays on a physical Android device.

**Expected behavior:** Expanding the player in Light mode displays a coherent light surface with readable dark text and light translucent controls. Dark and OLED modes retain their dark appearance. Theme changes are reflected immediately while the player is open.


## 🎼 Provider malformed-response fallback — 30 Dec 2026

<kbd>Implementation: committed to reliability fix branch</kbd> <kbd>Automated validation: pending</kbd>

- [x] Distinguish HTTP-success responses with unsupported payload shapes from network, timeout, HTTP and cancellation failures.
- [x] Skip retries against the same provider when its response shape is invalid; immediately try the alternate provider.
- [x] Exclude invalid-payload responses from network circuit-breaker counts while tracking them separately in diagnostics metrics.
- [x] Preserve stale-cache fallback when neither provider returns a valid response.
- [x] Add regression coverage for immediate fallback and repeated malformed responses without network-breaker trips.
- [ ] Run lint, typecheck, unit tests and Android build on the updated branch.

**Expected behavior:** A malformed response from one music provider must not waste retries or quarantine a provider as though its network were down. The alternate provider is attempted immediately.

> **Last reviewed:** 30 December 2026  
> **Scope:** Current repository implementation and active reliability/security work  
> **Live work:** [PR #148 — Security, Android Playback & Runtime Resilience](https://github.com/Wenodh/Music-Beta/pull/148)

> [!IMPORTANT]
> This roadmap separates code implementation from CI verification, deployment and physical-device validation. A feature is not marked complete merely because code or a test has been added.

## 🚦 Status legend

| Marker | Meaning |
|---|---|
| 🟢 Implemented | Code is present in the active branch |
| 🧪 Automated validation | Relevant automated checks pass on the current head |
| 📱 Device validation | Verified on representative physical devices |
| ☁️ Deployment | Required migrations, secrets and services are deployed |
| 🟡 In progress | Implementation or validation remains |
| ⚪ Planned | Not implemented yet |

## 🧭 Delivery map

```mermaid
flowchart TD
  P1[Phase 1 · Security hardening] --> P2[Phase 2 · Engineering quality]
  P2 --> P3[Phase 3 · Android playback reliability]
  P3 --> P4[Phase 4 · Observability & storage]
  P4 --> P5[Phase 5 · Production readiness]
  classDef implemented fill:#dcfce7,stroke:#15803d,color:#14532d
  classDef progress fill:#fef3c7,stroke:#b45309,color:#78350f
  classDef planned fill:#e5e7eb,stroke:#64748b,color:#1f2937
  class P1 implemented
  class P2,P3,P4 progress
  class P5 planned
```

## 🔎 Search clear-state reliability — 30 Dec 2026

<kbd>Implementation: committed to search-fix branch on PR #148</kbd> <kbd>Automated validation: pending</kbd>

- [x] Add one Redux action that clears search results, query, loading state and error state atomically.
- [x] Use the shared reset action from the navbar search overlay, route-change cleanup and dedicated Search error screen.
- [x] Synchronize the navbar's controlled input with global search state; cancel debounce and abort an in-flight request when search is cleared elsewhere.
- [x] Add reducer regression coverage proving a failed search and stale results are fully cleared.
- [ ] Run lint, typecheck, unit tests and Android build on the updated PR head.

**Expected behavior:** Clear dismisses the failed search everywhere, empties the search field, and prevents a late response from restoring the previous error/results.

## 🔐 Phase 1 — Security hardening

<kbd>Code: implemented in PR #148</kbd> <kbd>Deployment/device validation: pending</kbd>

- [x] Require active room membership for host/co-host moderation.
- [x] Prevent departed moderators from retaining active privileges through direct row updates.
- [x] Store local ECDH private keys as non-extractable CryptoKeys in IndexedDB.
- [x] Require peer fingerprint verification; retain changed keys as pending candidates.
- [x] Prevent encrypted-message plaintext downgrade.
- [x] Authenticate/rate-limit TURN credential requests and issue short-lived credentials.
- [x] Add rollback migrations and regression tests.
- [ ] Apply reviewed Supabase migrations to the target project.
- [ ] Deploy the updated `get-ice-servers` Edge Function.
- [ ] Configure a TURN credential provider/secret; STUN-only fallback is not equivalent to TURN relay.
- [ ] Verify first-contact and changed-key flows on two devices.
- [ ] Verify authenticated and guest calls across separate networks.

**Exit criteria:** migrations and Edge Function deployed; TURN relay confirmed; E2EE verification and calling behavior validated on physical devices.

## 🧰 Phase 2 — Engineering quality

<kbd>Implementation: present</kbd> <kbd>Quality Checks: passed</kbd> <kbd>Calling E2E: passed</kbd>

- [x] Add a production-source TypeScript type-check gate.
- [x] Validate known music API response shapes before caching.
- [x] Centralize error classification and safe diagnostic metadata.
- [x] Bound lazy-chunk recovery to avoid reload loops.
- [x] Enable Redux serializability checks with narrow Redux Persist action exclusions.
- [x] Classify insufficient-storage preflight errors as permanent so they fail immediately without entering the retry loop.
- [x] Strengthen the regression test to assert that the preflight rejection performs no retry/follow-up fetch.
- [x] Confirm the fix with passing Quality Checks and Calling Reliability E2E workflows.
- [ ] Continue strict-mode migration and bring test files into a dedicated TypeScript project.

**Exit criteria:** lint, typecheck, unit tests, production build and required E2E workflows pass on the current PR head.

## 📱 Phase 3 — Android playback reliability

<kbd>Implementation: native queue delivered</kbd> <kbd>Basic background auto-next: user verified</kbd> <kbd>Full device matrix: pending</kbd>

- [x] Select native playback only when the Android Capacitor plugin is registered.
- [x] Keep web/PWA playback on the HTML media backend.
- [x] Improve native bridge retries and chunked Blob-to-base64 transfer.
- [x] Include Media3 `mediaId` in native playback intent, rendering and ended events.
- [x] Ignore stale native events when their media ID does not match the active Redux song.
- [x] Add regression tests for matching, stale and missing native media IDs.
- [x] Defer PWA worker activation while playback or calls are active.
- [x] Move automatic next-track transitions to the native Media3 queue so they continue while the WebView is suspended.
- [x] Handle notification/headset Next and Previous through the native queue.
- [x] Apply native Repeat One, Repeat All and Shuffle behavior and reconcile track changes into Redux when the WebView is active.
- [x] Confirm basic locked/minimized background auto-next works (user-reported physical-device verification, 16 Dec 2026).
- [ ] Complete the wider lock-screen, notification, headset, repeat/shuffle and OEM battery-management matrix.
- [ ] Verify audio focus interruption/recovery and headset disconnect behavior.
- [ ] Verify offline downloads, airplane-mode playback and track transitions.
- [ ] Validate native queue behavior after process recreation and Android lifecycle edge cases; force-stop recovery is not promised.
- [ ] Migrate and validate native gapless playback/crossfade if product parity is required.
- [ ] Evaluate native equalizer, software volume boost and visualizer parity.

**Known boundary:** Media3 playback is not yet feature-identical to the web dual-buffer/Web Audio engine. Native automatic queue advancement is implemented, but gapless/crossfade, equalizer, software volume boost and visualizer parity remain outstanding.

## 📊 Phase 4 — Observability and storage resilience

<kbd>Implementation: partial</kbd> <kbd>Quota regression: passing in latest CI</kbd>

- [x] Recursively sanitize diagnostic values before persistence.
- [x] Redact credentials, tokens, sensitive query parameters, email and user identifiers.
- [x] Sanitize legacy stored diagnostic entries during load.
- [x] Bound diagnostic history by entry count, age and approximate storage size.
- [x] Add download quota preflight when Content-Length and StorageManager estimates are available.
- [x] Fix the quota-preflight retry classification without weakening the storage guard.
- [x] Confirm the quota regression test and complete Quality Checks workflow pass.
- [ ] Verify download failure/retry behavior on Android and web.
- [ ] Implement authenticated push-subscription persistence.
- [ ] Implement real Web Push/FCM delivery, authorization and idempotency before enabling push success responses.

**Known boundary:** browser quota estimates are advisory; IndexedDB writes remain authoritative. Push delivery is not implemented and must fail closed.

## 📦 Android release candidate — 1.0.9

- [x] Align `package.json` and `package-lock.json` to `1.0.9`.
- [x] Make Gradle derive `versionName` from root `package.json`.
- [x] Increment Android `versionCode` to `13`.
- [x] Separate unsigned debug CI builds from signed release builds.
- [x] Add version-tag (`vX.Y.Z`) validation and signed APK/AAB artifact publishing in GitHub Actions.
- [x] Document local signing, GitHub Actions signing secrets and manual Play Console upload.
- [ ] Run the updated Android workflow on the current PR head.
- [ ] Generate and install the signed 1.0.9 candidate; verify the upload certificate matches Play Console.
- [ ] Upload the AAB to Play Console internal testing and complete release acceptance.

**Release workflow:** Pull requests and feature-branch pushes do not run GitHub Actions. After each change reaches `main`, the version automation increments the patch version and Android `versionCode`; the automatic quality, Android debug and Calling E2E pipelines run against that updated version. Signed APK/AAB artifacts are produced only by an intentional manual Android workflow dispatch with the release option enabled. The workflow does not upload to Play Console automatically.

## 🚀 Phase 5 — Production readiness

<kbd>Planned</kbd>

- [ ] Complete security deployment and operational runbooks.
- [ ] Complete physical Android playback and calling test matrix.
- [ ] Run network-loss, process-lifecycle and recovery scenarios.
- [ ] Profile startup, memory, battery and long-session behavior.
- [ ] Verify privacy/diagnostic redaction and data-retention behavior.
- [ ] Prepare release notes, rollback instructions and support diagnostics.
- [ ] Complete release acceptance on web and Android.

## 🧪 Historical CI baseline (not current-head status)

The following run history predates the latest native queue and release-workflow changes. It is retained for context and must not be read as the current PR result. The most recent completed run before the storage retry fix was for commit `02a02c0c97709f78572b6a180a4a1b5aebda332c`:

| Workflow | Result | Detail |
|---|---|---|
| Build Android | 🟢 Passed | Android packaging completed successfully |
| Quality Checks | 🔴 Failed | `downloadManager.test.ts`: expected `failed`, observed `downloading` |
| Calling Reliability E2E | 🔴 Failed | Same shared unit-test failure; browser E2E steps did not run |

That run reported **528 passing tests and 1 failing test**. Root cause: the insufficient-storage preflight error was not included in the permanent-error classification and therefore entered the retry loop. The implementation and regression assertion have now been updated. On commit `bdbf390cf9ca2d8cdd8ef81be95e022b669c5996`, Quality Checks passed (dependency audits, lint, typecheck, unit tests and production build), and Calling Reliability E2E passed all four browser/Android-WebView-emulation tests. The Android Gradle build was still running when this roadmap update was written. These checks validate the code commit; the current branch may contain a later documentation-only commit.

## 🔁 Release and deployment sequence

```mermaid
sequenceDiagram
  participant Dev as Developer
  participant CI as GitHub Actions
  participant DB as Supabase
  participant Android as Android devices
  Dev->>CI: Push changes to active PR
  CI->>CI: Lint, typecheck, unit tests, build, E2E
  CI-->>Dev: Report checks
  Dev->>DB: Apply reviewed migrations and deploy Edge Function
  Dev->>Android: Install build and run device matrix
  Android-->>Dev: Record evidence and defects
  Dev->>CI: Fix defects and rerun checks
  Note over Dev,Android: Merge only after review and acceptance
```

## 📌 Working rules

1. Work only in the currently designated PR unless explicitly asked otherwise.
2. Never merge on the user's behalf.
3. Do not claim deployment or physical-device validation from a successful CI build.
4. Keep migrations paired with rollback guidance where appropriate.
5. Keep secrets out of source, logs, screenshots and documentation.
6. Update this roadmap whenever implementation status changes.

## 🔧 Playback and messaging reliability follow-up — 14 Dec 2026

<kbd>Implementation: committed to PR #148</kbd> <kbd>CI: earlier reliability checks passed; latest native-event changes pending</kbd>

- [x] Reset Redux playback position when `nextSong` or `prevSong` selects a different track. Repeat-one on automatic track completion preserves the current position semantics.
- [x] Add reducer regression tests for Next, Previous and repeat-one position behavior.
- [x] Treat an E2EE fingerprint-verification failure as a user-action blocker, not a transient transport error.
- [x] Persist blocked outbox state so the retry scheduler does not poll or resend messages while the peer identity remains unverified.
- [x] Resume blocked deliveries after the user explicitly confirms the peer fingerprint in Friends.
- [ ] Confirm Quality Checks, Calling Reliability E2E and Android build pass for the latest PR head.
- [ ] Validate queue position reset and fingerprint-gated delivery on physical Android devices / two separate accounts.

**Security boundary:** fingerprint verification remains mandatory. No plaintext fallback, automatic trust, or key replacement was introduced. A blocked message remains locally queued until explicit verification or user deletion.


## 📱 Native playback lifecycle hardening — 14 Dec 2026

<kbd>Code: committed to PR #148</kbd> <kbd>CI: pending latest head</kbd> <kbd>Physical device: pending</kbd>

- [x] Add the active Media3 `mediaId` to playback-intent, actual-rendering and track-ended bridge events.
- [x] Guard Redux reconciliation and queue advancement against stale or empty native media IDs.
- [x] Add unit coverage for matching, mismatched and missing media identities.
- [x] Extend the Android test matrix with rapid-skip/stale-event and Activity/WebView recreation scenarios.
- [ ] Confirm Android Gradle build, TypeScript checks, unit tests and Calling Reliability E2E on the latest PR head.
- [ ] Validate rapid skips with notification/headset controls on physical Android hardware.
- [ ] Validate minimize/reopen and process-death behavior on supported devices; do not promise force-stop recovery.

**Design boundary:** Media3 remains the process-independent playback owner. This change hardens the bridge event contract; it does not introduce a second native queue or claim recovery after Android force-stop.


## 📱 Native queue and release alignment — 16 Dec 2026

- Native Media3 queue now owns background automatic track transitions; the app owner confirmed the lock/minimize auto-next scenario works.
- Native notification/headset queue navigation and repeat/shuffle are implemented; continue the complete physical-device matrix before broad release.
- Android candidate baseline was `1.0.9` / `versionCode 13`; subsequent merges to `main` automatically increment both values.
- `versionName` and `versionCode` are read from `package.json` (`version` and `androidVersionCode`); the About screen displays those values. A post-merge automation commit increments the patch version and build code for each change merged to `main`.
- Automatic pipelines run only after a change reaches `main`; the version-bump commit is the trigger for quality checks, Android debug build and Calling E2E. Signed APK/AAB builds remain manual.
- Play Console upload remains a deliberate manual approval step; no automatic store publication is configured.


## 🎧 Cross-device recommendation profiles — 27 Dec 2026

<kbd>Implementation: committed to follow-up PR</kbd> <kbd>Supabase migration: not yet deployed</kbd> <kbd>Automated validation: pending</kbd>

- [x] Load private cloud listening events for the authenticated account.
- [x] Merge cloud events with locally pending events by immutable event ID to avoid double-counting.
- [x] Keep guest events device-local and exclude them from signed-in profiles.
- [x] Exclude other accounts' local events from the active account's taste profile.
- [x] Bound cloud reads to 180 days / 2,000 events per refresh and cache the computed profile for 60 seconds.
- [x] Fall back to account-owned local events if the cloud table is unavailable.
- [ ] Apply `20261223000000_authenticated_listening_events.sql` to the intended Supabase project.
- [ ] Validate cross-device profile continuity with two devices signed into the same account.
- [ ] Validate guest-to-sign-in and account-switch isolation.
- [ ] Add recommendation-quality measurement: recommendation-to-play conversion, early skips, saves, repeat listens and new-artist discovery.

**Deployment boundary:** code can read the cloud table, but cross-device taste history remains inactive until the migration is applied. No guest events are uploaded or retroactively attached to an account.

## 📥 Offline Library and mobile downloads — 30 Dec 2026

- [x] Make Library name/artist sorting safe when offline or provider metadata is missing.
- [x] Use the same null-safe text comparator in offline, favorites and playlist sorting.
- [x] Add **Download for offline** to the expanded mobile player's More action sheet.
- [x] Route current-track downloads through the shared download manager and IndexedDB offline storage rather than a temporary browser download.
- [ ] Validate artist sorting with incomplete offline metadata on Android.
- [ ] Validate current-track download from the expanded mobile player, then confirm it appears in Library → Offline and plays in airplane mode.
- [x] Align app version to `1.0.10` / Android `versionCode 14`.
- [x] Add context-based Explorer queues: intentional selection replaces the old queue, starts the selected track first and preserves the following collection order.
- [x] Prevent collection-page navigation from overwriting the active playback queue.
- [ ] Validate automatic next-track playback from Search, Explore, Artist, Album and Playlist on Android and web.


## 🔎 Search filter persistence — 30 Dec 2026

- [x] Preserve the selected category when the search query changes.
- [x] Keep All, Songs, Albums, Artists and Playlists tabs visible even when a category has zero matches.
- [x] Show a clear empty state for a selected category with no matches.
- [x] Continue resetting pagination and aborting stale load-more requests on each new query.
- [ ] Validate changing queries while each category filter is selected on web and Android.


## 🔎 Two-provider search resilience — 30 Dec 2026

<kbd>Implementation: committed to follow-up PR stacked on #148</kbd> <kbd>Automated validation: pending</kbd>

- [x] Keep the configured primary and secondary JioSaavn API hosts in deterministic priority order.
- [x] Skip providers whose circuit breakers are cooling down.
- [x] Count fallback attempts consistently for the secondary provider.
- [x] Add structured, privacy-safe diagnostics (HTTP status, content type, body type, schema keys, collection counts, approximate size, endpoint path and attempt) without logging response values or search terms.
- [x] Add regression coverage proving malformed-payload diagnostics contain useful shape metadata but no user query or response values.
- [x] Preserve stale-cache fallback when both configured providers fail.
- [x] Remove the experimental third-party `saavn.sumit.co` provider and its fallback/test references.
- [x] Recognize the primary global-search response's nested `data.<category>.results[]` collections without weakening validation for arbitrary objects.
- [x] Preserve the original grouped response envelope for the Search UI.
- [ ] Run focused Vitest, lint, typecheck and production build on the PR head.

**Operational boundary:** Vibe On uses only the primary and secondary public JioSaavn API hosts. Both are unofficial external dependencies and have no availability SLA. Do not silently add another provider; evaluate a Vibe On-controlled proxy if reliability remains insufficient.


## 🎚️ Visualizer performance — 30 Dec 2026

<kbd>Implementation: committed to the active PR #148 branch</kbd> <kbd>Automated validation: pending</kbd> <kbd>Physical-device validation: pending</kbd>

- [x] Default new player state to `None` while retaining previously persisted visualizer selections.
- [x] Add an explicit `None` option to desktop, compact-player and expanded-player visualizer controls.
- [x] Avoid visualizer-only Web Audio initialization and analyser reads when `None` is selected; preserve Web Audio initialization when the equalizer requires it.
- [x] Throttle Bars rendering to approximately 15 FPS and other existing visual styles to approximately 30 FPS.
- [x] Pause canvas drawing while the document is backgrounded and resume when it becomes visible.
- [x] Add reducer regression coverage for the default and explicit visualizer selection.
- [ ] Run unit tests, lint, typecheck and production build on the current PR head.
- [ ] Install the debug APK and profile playback/UI smoothness on a low-end Android device.
- [ ] Implement native Media3 audio-session visualizer integration separately if native visualizer effects are still required; the current canvas visualizer is Web Audio-based and does not receive Media3 audio-session data.

**Performance boundary:** `None` disables visualizer work; it does not disable the equalizer. Bars is the lightweight visual option. No automatic hardware-tier detection is introduced until representative device profiling establishes reliable thresholds.


## ⚡ Library tab-switch performance — 31 Dec 2026

<kbd>Implementation: committed to PR #148</kbd> <kbd>Automated validation: pending</kbd> <kbd>Device profiling: pending</kbd>

- [x] Add an IndexedDB v2 lightweight `songLibrary` store that excludes audio blobs from Library reads.
- [x] Backfill metadata for existing v1 downloads during the IndexedDB upgrade without deleting or rewriting their audio records.
- [x] Keep lightweight offline metadata and artwork object URLs cached across Favorites ↔ Offline tab switches.
- [x] Refresh the metadata cache when the downloaded-ID list changes; revoke replaced artwork URLs and clean up on unmount.
- [x] Load full offline records only when playback is requested, preserving the existing playback queue contract.
- [x] Remove per-card Framer Motion layout and entrance animations from Favorites and Offline collections.
- [ ] Run unit tests, lint, typecheck and production build on the current PR head.
- [ ] Validate first Offline entry, repeated tab switching, downloads/removals and offline playback on Android and web.
- [ ] Profile large Libraries; consider list virtualization only if device measurements show it is still needed.

**Expected behavior:** after the first Offline load, switching between Favorites and Offline should reuse cached metadata and artwork rather than repeatedly cloning audio blobs from IndexedDB or recreating every artwork URL. New downloads and removals remain reflected in the Offline list.
