# 📱 Android Build & Environment Guide

This guide covers a clean local Android build for Vibe On. The Android app uses Capacitor and AndroidX Media3; the web bundle is built first and then copied into the native project.

## 🧰 Prerequisites

- **Node.js:** 22 or newer (matches `package.json` and CI).
- **npm:** use the version bundled with your supported Node.js installation.
- **JDK:** 21.
- **Android Studio:** current stable release with Android SDK Platform 36 and Android SDK Build-Tools 36.x installed.
- **Gradle:** use the checked-in wrapper (Gradle 8.14.3); do not install or invoke a separate system Gradle.
- **Android SDK environment:** configure `ANDROID_HOME` (or Android Studio's SDK path) and ensure platform-tools are on `PATH`.

The current release candidate is **Vibe On 1.0.8 (versionCode 12)**. The application ID is `com.wenodh.vibeon`; min SDK is 24, compile SDK is 36 and target SDK is 36. Both `versionName` and Android `versionCode` are read from the root `package.json` (`version` and `androidVersionCode`). Update those two fields together for a release; the Gradle file consumes them automatically. Never reuse a previously submitted version code. Never reuse a previously submitted version code.

## 🚀 Fresh checkout → Debug APK

Run from the repository root:

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

The debug APK is generated at:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

To install on a connected device with USB debugging enabled:

```bash
./gradlew installDebug
```

Or install the APK using Android Studio / `adb install -r`.

## 🔐 Environment and secrets

The web build requires the app's configured Supabase URL and public anon key:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

Use a local, untracked `.env` file for local builds. Never put a service-role key, OAuth client secret, TURN shared secret, signing password, or other private credential in a `VITE_*` variable; Vite variables are bundled into client assets.

Google services are optional for a local debug build. If Firebase/FCM functionality is needed, configure the appropriate `android/app/google-services.json` privately. Do not commit credentials or production configuration.

## 🏷️ Release signing

Release builds are blocked unless a valid signing configuration is present. Configure either an untracked `android/signing.properties` file or the following environment variables. The keystore must be the same upload key registered with Play App Signing for existing app updates:

- `RELEASE_STORE_FILE`
- `RELEASE_STORE_PASSWORD`
- `RELEASE_KEY_ALIAS`
- `RELEASE_KEY_PASSWORD`

Keep the keystore and signing properties out of source control; store encrypted backups securely. `RELEASE_STORE_FILE` may be an absolute path or a path resolved by the Gradle app module/root fallback. Build a release bundle from the `android` directory:

```bash
./gradlew bundleRelease
```

Expected output:

```text
android/app/build/outputs/bundle/release/app-release.aab
```

For a local release build, make sure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set before the web build. Verify the AAB signature before uploading:

```bash
keytool -printcert -jarfile app/build/outputs/bundle/release/app-release.aab
```

### GitHub Actions release build

- Pull requests and ordinary `main` pushes build and publish a **debug APK artifact only**; they do not require production signing credentials.
- Push a version tag matching `package.json` (for example `v1.0.8`) to trigger a signed release build, or run the workflow manually with **Build signed release APK and Play Store AAB** enabled.
- Configure these GitHub Actions secrets: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `RELEASE_KEY_BASE64` (base64-encoded upload keystore), `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS`, and `RELEASE_KEY_PASSWORD`.
- The workflow validates that a tag version matches `package.json`, then uploads a signed APK and Play Store AAB as workflow artifacts. It does **not** publish to Google Play automatically; review and upload the AAB in Play Console yourself.

## 🧪 Troubleshooting

| Symptom | Check |
|---|---|
| Gradle cannot find Java | Verify `JAVA_HOME` points to JDK 21 and restart the terminal/Android Studio. |
| SDK platform missing | Install Android SDK Platform 36 and Build-Tools 36.x through SDK Manager. |
| Web assets are stale | Run `npm run build` and `npx cap sync android` again. |
| Native plugin unavailable | Confirm the plugin is installed, registered and synced into Android; inspect Logcat. |
| OAuth callback fails | Confirm the configured redirect URI matches `com.wenodh.vibeon://auth/callback` and the provider/Supabase settings. |
| Release build refuses to run | Verify all four signing values and the keystore path; never bypass the release-signing guard. |

## 🔗 Related documentation

- [Canonical Developer Guide](../docs/DEVELOPER_GUIDE.md)
- [Android media test matrix](../docs/ANDROID_MEDIA_TEST_MATRIX.md)
- [Engineering roadmap](../docs/ROADMAP.md)
- [Google Play deployment checklist](../docs/GOOGLE_PLAY_DEPLOYMENT.md)

> [!NOTE]
> A successful Gradle build proves packaging only. It does not prove background playback, lock-screen controls, audio focus, headset handling, offline playback, calling, or production service configuration. Complete the physical-device matrix before release.
