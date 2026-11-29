# CinemaX Desktop Ultra Glass (`v2.5.0`)

Native Windows PC (`x64`) application for **Movies, TV Series, Hot Series, Reels Drama, Studios & OTT Hubs, Stars/Actors, & Live TV**, powered by parallel in-app direct extractors and a VisionOS / Pixel frosted-glass desktop player.

## What's New in `v2.5.0`
- **Resilient Auto-Failover Player (`player.js`):** 7.5s connection watchdog, fatal error & missing-audio detector, and smart faster-stream upgrades automatically step `Server 1 → Server 2 → Server 3...`.
- **`HW` / `SW` / `SW+HW` Decoder Engine & Audio Fix (`decoderBridge.cjs`):** Persistent Chromium decoder flags (`HW` / `SW` / `SW+HW`), automatic silent-audio detection, 1-click Built-in FFmpeg Codec Engine installer (`AAC` real-time remux for AC3/DTS/EAC3 MKVs), plus 1-click **VLC / PotPlayer / MPV / MPC-HC** launch.
- **In-Player Season & Episode Sidebar + Auto-Hide Zen Mode + Auto-Next Episode:** Browse all seasons and episode cards without leaving the player; auto-hides all top/bottom/server bars after 2.6s of inactivity while watching; 6s countdown **Up Next** overlay with season-to-season rollover.
- **True Non-Blocking Mini-Player & OS PiP:** Clicking **🗗 Mini** docks the video into a draggable corner PiP card so you can freely browse Home, Actors, OTT, Studios, and Live TV behind it — plus native OS Desktop PiP (`📌 OS PiP`) while keeping the main taskbar app fully browsable.
- **Dedicated Studios, OTT Platforms & Actors Hubs (`hubs.js`) + Specular Glass UI:** Curated hubs for Netflix, Apple TV+, Prime Video, Disney+, Max/HBO, Hulu, Crunchyroll, JioHotstar, SonyLIV, ZEE5, Marvel, DC, A24, Pixar, Studio Ghibli, Warner Bros, Sony, and YRF, plus Cinemascope Actor Profiles & Full Filmographies.
