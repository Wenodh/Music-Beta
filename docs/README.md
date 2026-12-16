# 📚 Vibe On Documentation Hub

Welcome! This index points to the maintained documentation and explains which documents are authoritative.

## 🚀 Start here

| If you are… | Read |
|---|---|
| New to the project | [Root README](../README.md) |
| Setting up or changing code | [Developer Guide](DEVELOPER_GUIDE.md) |
| Looking for what is implemented next | [Engineering Roadmap](ROADMAP.md) |
| Learning product workflows | [User Guide](USER_GUIDE.md) |
| Building the Android app | [Android Build Guide](../android/BUILD_INSTRUCTIONS.md) |
| Testing Android playback/calling | [Android Media Test Matrix](ANDROID_MEDIA_TEST_MATRIX.md) |
| Investigating playback issues | [Playback Diagnostics](PLAYBACK_DIAGNOSTICS.md) |

## 🧱 Architecture and engineering

| Document | Purpose |
|---|---|
| [Phase 3 Architecture](phase-3-architecture.md) | Historical design specification for advanced music features |
| [Phase 3 Testing](phase-3-testing.md) | Historical test strategy; verify current checks before relying on old totals |
| [Phase 4 Architecture](phase-4-architecture.md) | Social listening architecture specification |
| [Phase 4 Testing](phase-4-testing.md) | Historical validation matrix; device and CI status may have changed |
| [Android Build Guide](../android/BUILD_INSTRUCTIONS.md) | Current Node/JDK/SDK requirements and debug/release build commands |
| [Google Play deployment](GOOGLE_PLAY_DEPLOYMENT.md) | Versioning, signing, release artifacts and Play Console submission checklist |
| [Android Media Matrix](ANDROID_MEDIA_TEST_MATRIX.md) | Current physical-device scenarios and known native parity boundaries |
| [Deep Architectural Audit](audits/deep_architectural_audit.md) | Dated audit findings; verify each finding against current code |
| [Performance Audit](audits/performance_responsiveness_audit.md) | Dated performance review and recommendations |
| [Historical product roadmap](VIBE_ON_PRODUCT_ROADMAP.md) | Prior product/architecture assessment; superseded for current execution status |

## 🎼 Feature specifications

These documents describe individual product areas. They are design/behavior references, not independent proof that every described capability is currently shipped.

- [Collaborative playlists](collaborative-playlists.md)
- [Community discovery](community-discovery.md)
- [Group listening](group-listening.md)
- [Listening history and analytics](listening-history-and-analytics.md)
- [Listening parties](listening-parties.md)
- [Offline and downloads](offline-and-downloads.md)
- [Queue management](queue-management.md)
- [Recommendation engine](recommendation-engine.md)
- [Song Globe](song-globe.md)

## 🔐 Policy and operations

- [Google Play deployment](GOOGLE_PLAY_DEPLOYMENT.md)
- [Android 1.0.8 release notes](releases/1.0.8.md)
- [Privacy policy draft](PRIVACY_POLICY_DRAFT.md) — draft only; obtain appropriate legal review before publishing.

## 🧭 Which document wins?

1. **Current code** is authoritative for runtime behavior.
2. **Engineering Roadmap** is authoritative for current implementation and validation status.
3. **Developer Guide** is authoritative for development workflows and architecture guidance.
4. Feature specifications and audit reports provide context; check their date and verify claims against code.

## 🎨 Markdown visual conventions

- 🟢 Implemented / verified
- 🟡 In progress / partial
- 🔴 Failed / blocked
- ⚪ Planned
- 📱 Physical-device validation
- ☁️ Deployment / infrastructure
- 🔐 Security-sensitive behavior

Use Mermaid for architecture, sequence and state diagrams. Use GitHub Markdown callouts for important notes. Keep diagrams accessible, concise and synchronized with the implementation. Avoid unsupported CSS colors or animations.
