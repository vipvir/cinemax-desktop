# CinemaX Desktop (Windows PC Edition)

Full desktop companion of the CinemaX Android app built with Electron, Chromium Video Engine, HLS.js, and CinemaX's live APIs (`moviesbuzz.top` + `apk.moviesbuzz.top`).

## Included Features
- **Home & Explore:** Featured Hero Spotlight, Quick Filter Chips (Asian Hot, Movies, Series, K-Drama, Bollywood, Anime), Continue Watching, Cast, Reviews/Comments & Season/Episode Drawer.
- **Dedicated Live TV Hub:** Featured Channels Spotlight, Search Bar, Refresh (`↻`) + Auto/Manual Network Scan + Working-Only Filter, Country Pills, **🏆 Top Channels**, Type Sections, Upcoming Shows EPG & Related Channels.
- **Hot Series & Reels Drama:** Full Hot Series studios & catalog + ChartDrama Reels episodes with custom Referer headers.
- **Sync & Monetization:** Sign In / Register / Device Replacement, Watchlist & History cloud sync, Daily Check-in, Watch Coins & VIP Store, VipPay submission, Notice Board, Movie Request form, and Admin Control Panel (with 1-Tap M3U Provider Presets & 1-Click Scan All).

## Build Windows `.exe` via GitHub Actions (Recommended)
1. Push this `cinemax-pc/` folder to a GitHub repository (`main` or `master` branch).
2. Open the **Actions** tab → **Build CinemaX Windows EXE** (triggers automatically on push, or click **Run workflow**).
3. Download **`CinemaX-Windows-EXE`** artifact containing:
   - `CinemaX-Setup-1.5.0.exe` (Windows Installer)
   - `CinemaX-Portable-1.5.0.exe` (Zero-install Portable EXE)

## Build Locally on a Windows PC
```powershell
pnpm install
pnpm run verify
pnpm run dist:win
```
Generated `.exe` binaries appear inside `dist/`.
