# iOS Unofficial Distribution

Vibe On shares its React + TypeScript application code with iOS through Capacitor. The iOS native wrapper is generated in CI so this workflow does not commit a generated Xcode project or change the Android project.

## Build installers with GitHub Actions

The **Build Mobile Installers** workflow runs when:

- Code is pushed to `ios/unofficial-distribution`.
- A pull request targeting `main` is opened or updated.
- The workflow is started manually from the Actions tab.

It produces two downloadable artifacts:

| Artifact | Purpose |
| --- | --- |
| `vibeon-android-debug-apk` | Debug APK for Android testing. It is not a Play Store release. |
| `vibeon-ios-unsigned-ipa` | Unsigned iOS package intended to be re-signed by a sideloading tool. It is not directly installable as-is. |

Open **GitHub → Actions → Build Mobile Installers → latest run → Artifacts** to download them. Artifacts are retained for 14 days.

The existing Android release workflow remains responsible for release APK/AAB builds. A signed Android release still requires the configured Android keystore secrets.

## Install the iOS build unofficially

The CI-produced IPA is deliberately unsigned. This avoids storing an Apple distribution certificate or private signing key in GitHub and lets the user sign the package locally with a supported sideloading tool such as AltStore or SideStore.

Typical process:

1. Download `vibeon-ios-unsigned-ipa` from the successful Actions run and extract the IPA.
2. Import the IPA into AltStore/SideStore and sign it using the user's own Apple ID.
3. Trust the developer profile on the iPhone if iOS prompts for it.
4. Keep the sideloading tool available to refresh the app before the free signing period expires.

A free Apple ID generally has a 7-day signing validity and app-count/provisioning limitations. Paid Apple Developer membership provides longer-lived signing and additional distribution options. Sideloading availability and limits can vary by iOS version and signing method.

## Important limitations

- An unsigned IPA is a build artifact, **not a ready-to-install signed app**. It must be signed for the target device.
- This workflow does not use Apple certificates, provisioning profiles, or App Store Connect credentials.
- The workflow generates the Capacitor iOS project at build time using `@capacitor/ios` 8.x. The generated `ios/` directory is not committed.
- Sharing React code does not make Android-native plugins work on iOS automatically. Features that rely on Android-specific native code need iOS implementations and real-device testing.
- Background audio, lock-screen controls, Bluetooth/headset commands, calling, and push notifications require iOS-specific validation. A successful IPA build does not certify those behaviors.
- If the app requires Supabase at build time, configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as GitHub Actions repository or environment secrets. These are public client configuration values, not service-role credentials.

## Local iOS development

A Mac with Xcode is required for local iOS builds:

```bash
npm ci
npm run build
npm install --no-save --package-lock=false @capacitor/ios@^8.6.0
npx cap add ios
npx cap sync ios
npx cap open ios
```

Open the generated project in Xcode to configure signing, select a simulator or device, and run it. Do not commit signing certificates, provisioning profiles, or private keys.
