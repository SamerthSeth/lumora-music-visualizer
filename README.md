# Lumora

Lumora is a Windows desktop music visualizer and Spotify companion. It pairs a dark, ambient workspace with system-audio-reactive visuals, an optional desktop lighting overlay, lyrics, and an offline-first Session Studio.

## Features

- Capture Windows system audio and drive the visualizer and desktop overlay.
- Connect to Spotify with OAuth PKCE to view the current track, lyrics, and playback controls.
- Build lighting recommendations in Session Studio. It works with an offline demo, with optional Meko context integration.
- Keep Meko credentials in memory for the current app session; they are not written to the project or saved by the app.

Lumora uses Windows WASAPI for audio capture, so the native desktop app currently targets Windows.

## Download

Download the source with **Code → Download ZIP** on this repository page. For a Windows installer, open **Releases** and download the `.exe` or `.msi` asset. A GitHub Actions workflow builds and publishes installers when a `v*` tag matching the app version is pushed.

## Run from source

### Prerequisites

- Windows 10 or 11
- Node.js 22 and npm
- Rust stable with the MSVC toolchain
- Microsoft C++ Build Tools and the WebView2 Runtime

Install the Tauri Windows prerequisites before building the native app. If `rustup` is already installed, select the MSVC toolchain with `rustup default stable-x86_64-pc-windows-msvc`.

### Development

```powershell
git clone https://github.com/SamerthSeth/lumora-music-visualizer.git
cd lumora-music-visualizer
npm ci
npm run tauri -- dev
```

Build the frontend or the Windows desktop installer:

```powershell
npm run build
npm run tauri -- build
```

The installer files are written under `src-tauri/target/release/bundle/`.

## Spotify setup

Lumora uses Spotify's PKCE authorization flow and does not need a client secret. Add this redirect URI to the Spotify app used by this project:

```text
http://127.0.0.1:43821/callback
```

The Spotify client ID is public application configuration in `src-tauri/src/lib.rs`. Spotify login and playback features require a reachable Spotify account and an active playback device. OAuth tokens are held in memory and you may need to reconnect after restarting Lumora.

## Optional Meko context

Session Studio works without Meko. To use shared memory and knowledge, enter a Meko API key and datapack ID in Session Studio. Lumora sends the session request to Meko only when you choose to test the connection or generate a live-context plan. You can also explicitly record a generated decision to the selected Meko conversation.

## Project layout

```text
src/                 React interface and session planning
src-tauri/src/       Rust desktop commands, Spotify, and Windows audio capture
.github/workflows/   Windows build and release automation
```

## Notes

- The desktop overlay and system-audio capture require the Tauri app; opening the frontend alone in a browser does not provide native audio or window controls.
- This repository does not currently include an open-source license. Add a license before granting others rights to redistribute or modify the code.
