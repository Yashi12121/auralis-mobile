# Auralis Mobile (Android)

Android version of **Auralis** with the exact same glass UI, syllable-synced lyrics, WebGL reactive visuals, pure-WebAssembly request signer, and **GitHub Releases online APK auto-updater**.

## Features

- **100% Identical UI**: Same design tokens, glass surfaces, fonts, animations, and fullscreen dynamic visuals as Auralis Desktop, adapted with Android safe-area insets and touch ergonomics.
- **Native Android HTTP (`CapacitorHttp`)**: Bypasses WebView CORS restrictions for streaming and API calls.
- **In-App GitHub Online Updater**: Automatically checks your GitHub Releases (`VITE_GITHUB_REPO`), shows the native Auralis Update modal, downloads the new `.apk` with live progress, and launches the Android installer directly.
- **Automated Cloud APK Builds**: Pushing a tag like `v2.2.1` triggers GitHub Actions to compile the `.apk` and publish a GitHub Release automatically.

## Setup GitHub Online Updates

1. Create a GitHub repository (e.g. `yourname/auralis-mobile`) and push this folder to it.
2. Copy `.env.example` to `.env` and set:
   ```env
   VITE_GITHUB_REPO=yourname/auralis-mobile
   ```
3. To release a new version to all Android users:
   - Bump `"version"` in `package.json` (e.g. `"2.2.1"`).
   - Commit, tag, and push:
     ```bash
     git tag v2.2.1
     git push origin main --tags
     ```
   - GitHub Actions automatically builds `Auralis-v2.2.1.apk` and publishes it to **Releases**. Every installed app will automatically detect and install the update.

## Local Development & APK Build

```bash
npm install
npm run dev          # Preview in browser
npm run android:sync # Build web bundle + sync into android/
npm run android:open # Open in Android Studio to build/run APK
```
