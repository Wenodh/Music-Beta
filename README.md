# 🎧 Vibe On

<p align="center">
  <strong>Music discovery · Personal library · Offline listening · Social listening</strong><br/>
  A React + TypeScript music experience for the web and Android.
</p>

![React](https://img.shields.io/badge/React-UI-149ECA?logo=react&logoColor=white) ![TypeScript](https://img.shields.io/badge/TypeScript-typed-3178C6?logo=typescript&logoColor=white) ![Capacitor](https://img.shields.io/badge/Capacitor-Android-119EFF?logo=capacitor&logoColor=white) ![Supabase](https://img.shields.io/badge/Supabase-auth%20%26%20sync-3ECF8E?logo=supabase&logoColor=white)

> [!NOTE]
> Current app release candidate: **1.0.8** · Android `versionCode`: **12** · Application ID: `com.wenodh.vibeon`.
>
> This README describes the repository's current architecture at a high level. Feature availability can differ between web and Android; consult the implementation status and platform matrix in the documentation before assuming parity.

## ✨ What is Vibe On?

Vibe On combines music discovery and playback with a portable personal library, offline downloads, synchronized listening, direct communication, and a native Android experience.

### Product areas

| Area | What it provides |
|---|---|
| 🎵 Music | Search, discovery, playback, queues, lyrics and listening history |
| 📚 Library | Favorites, playlists, import/export and local persistence |
| 📥 Offline | Download management and IndexedDB-backed local audio |
| 👥 Social | Friends, direct messaging, calls and group listening |
| 📱 Android | Capacitor shell and native Media3 playback integration |
| ☁️ Sync | Supabase authentication, database persistence and Realtime features |

## 🧭 Architecture at a glance

```mermaid
flowchart TB
  U[Web / PWA / Android user] --> UI[React + TypeScript UI]
  UI --> STATE[Redux Toolkit state]
  UI --> PLAY[Playback services]
  UI --> SOCIAL[Social & calling services]
  STATE <--> LOCAL[IndexedDB / browser storage]
  PLAY --> WEB[Web audio engine]
  PLAY --> NATIVE[Capacitor bridge → Android Media3]
  SOCIAL <--> SB[Supabase Auth / Postgres / Realtime]
  UI --> API[Music API provider]
```

### Platform playback paths

```mermaid
flowchart LR
  A[Playback request] --> B{Platform}
  B -->|Web / PWA| C[HTMLAudio + Web Audio]
  B -->|Android with native plugin| D[Capacitor bridge]
  D --> E[Media3 / ExoPlayer]
  C --> F[Audio output]
  E --> F
```

Android and web playback are not yet feature-identical. See [Android media test matrix](./docs/ANDROID_MEDIA_TEST_MATRIX.md) for known parity boundaries and device validation steps.

## 🛠️ Technology

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, Framer Motion
- **State:** Redux Toolkit and Redux Persist
- **Web storage:** IndexedDB and browser storage APIs
- **Backend:** Supabase Auth, Postgres and Realtime
- **Android:** Capacitor and AndroidX Media3
- **Quality:** Vitest, Playwright, ESLint, TypeScript and GitHub Actions

## 🚀 Run locally

### Requirements

- Node.js 22 or newer (matches `package.json` and CI)
- npm
- Android Studio + JDK 21 only when building the Android app

### Setup

```bash
git clone https://github.com/Wenodh/Music-Beta.git
cd Music-Beta
npm ci
# Create .env locally and add the required Supabase configuration
npm run dev
```

Configure the Supabase values required by the app in your local environment. Never commit real credentials or production secrets.

### Quality checks

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
```

Run the checks relevant to your change. The E2E command may require the Playwright browser dependencies and configured test environment.

## 📚 Documentation

Start with the [documentation index](./docs/README.md).

| Document | Purpose |
|---|---|
| [Developer Guide](./docs/DEVELOPER_GUIDE.md) | Setup, architecture, workflows and troubleshooting |
| [User Guide](./docs/USER_GUIDE.md) | Product usage |
| [Roadmap](./docs/ROADMAP.md) | Current implementation status and next milestones |
| [Android build guide](./android/BUILD_INSTRUCTIONS.md) | JDK/SDK requirements and debug/release build steps |
| [Google Play deployment](./docs/GOOGLE_PLAY_DEPLOYMENT.md) | Versioning, upload signing, AAB generation and Play Console checklist |
| [Android 1.0.8 release notes](./docs/releases/1.0.8.md) | Candidate highlights and release acceptance checklist |
| [Android media matrix](./docs/ANDROID_MEDIA_TEST_MATRIX.md) | Physical-device playback and calling validation |
| [Playback diagnostics](./docs/PLAYBACK_DIAGNOSTICS.md) | Collecting useful diagnostics |
| [Privacy policy draft](./docs/PRIVACY_POLICY_DRAFT.md) | Draft privacy disclosures; not a legal approval |
| [AI agent instructions](./AGENTS.md) | Repository rules for coding agents |

## 🔐 Security and deployment notes

- Do not commit Supabase service-role keys, TURN shared secrets, OAuth client secrets, VAPID private keys or other credentials.
- Apply reviewed Supabase migrations and deploy Edge Functions deliberately; a code merge does not deploy database changes.
- TURN relay requires a configured credential provider/secret. Without it, the client may fall back to STUN-only connectivity.
- End-to-end encryption requires peer fingerprint verification. Never bypass verification or downgrade encrypted messages to plaintext.
- Push delivery is not considered operational until authenticated subscription storage and a real delivery provider are configured.

## 🗺️ Current engineering work

The active implementation and validation status is tracked in [docs/ROADMAP.md](./docs/ROADMAP.md) and the current pull request. Historical audits and feature proposals are not proof that a feature is currently shipped.

---

<p align="center">Built with 🎧 by <a href="https://github.com/Wenodh">Wenodh</a></p>
