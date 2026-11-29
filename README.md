# CinemaX Desktop Pro (`v2.0.0`)

Native Windows PC (`x64`) application for **Movies, TV Series, Hot Series, Reels Drama & Live TV**, powered by in-app multi-provider stream extraction and a custom CinemaX theater player.

## Key Features (v2.0.0)
- **Full In-App Extraction Engine (`electron/extractors/`)**:
  - 11 parallel client-side providers (`BDIX`, `Fojik / MLWBD`, `HDHub4u`, `BollyFlix`, `HotMaza`, `VidBolt`, `OneTouchTV`, `HDGharTV`, `DahmerMovies`, `Cat3Movie / Vivamax`, `Flixsix`) + `MoviesBuzz` backend streams.
  - Built-in embed unpackers (`Streamtape`, `Filemoon`, `DoodStream`, `Voe`, `PackedVideo` / `OK.ru` / `Mixdrop` / `StreamWish` / `VidHide`) and an isolated headless Chromium `StreamSniffer` with ad-domain blocking.
- **Custom CinemaX Glass Player**:
  - Auto-hiding HUD, hover timeline scrubber, dual-audio track selector (`hls.audioTracks`), adaptive bitrate quality selector, `100%–200%` software audio boost, playback speed (`0.75x–2.0x`), aspect ratio toggle (`Fit / Fill / Stretch`), Always-on-Top Mini Mode (`🗗`), Stats for Nerds (`I`), and 1-click **VLC / PotPlayer / MPC-HC / MPV** external launcher for HEVC/AC3 `.mkv` files.
- **Subtitles & Instant Auto-Translate**:
  - Online subtitle search (`OpenSubtitles v3`), drag-and-drop `.srt` / `.vtt`, timing sync (`G` / `H` `±100ms`), and one-click translation to বাংলা, हिन्दी, اردو, العربية, or English.
- **Offline Downloads Manager (MP4/MKV + `.m3u8` HLS)**:
  - Multi-worker HLS segment downloader (with AES-128 decryption & optional `ffmpeg` muxing) alongside direct downloads and local offline playback.
- **Live TV Power Features**:
  - Search, Auto/Manual client scanner, Working-Only filter, Country chips, EPG + Related Channels drawer, keyboard channel surfing (`PgUp`/`PgDn`/`0–9`), and **2×2 Live TV Quad Multi-View**.
- **Modern Windows Integration**:
  - Windows 11 Mica translucency, dynamic Ambilight aura, collapsible sidebar, Cinemascope Full-Canvas Detail View (Trailers & Clickable Actor Filmography), `Ctrl+K` Spotlight Command Palette, Synced Watch Party (PC ↔ Android), Mobile QR Sync, System Tray, Media Keys, Discord Rich Presence, and GitHub Releases auto-updater.

## Build Windows Installer & Portable EXE
```bash
pnpm install
pnpm run verify
pnpm run dist:win
```
