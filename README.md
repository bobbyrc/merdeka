# merdeka

Native desktop GUI for [Gemba/Skyscraper](https://github.com/Gemba/Skyscraper/), built with **Wails v3** (Go backend + React / TypeScript / Tailwind CSS frontend).

## Features

- **Scrape & Generate Runner**: Two-step Skyscraper workflow (gather from online/local modules into cache, then generate gamelists for EmulationStation, ES-DE, RetroBat, Batocera, Attract-Mode, Pegasus, or RetroArch) with live sanitized CLI preview, real-time progress/ETA, and color-coded logs.
- **Interactive Match Picker**: Runs Skyscraper inside a PTY (`NO_COLOR=1`) so `--flags interactive` candidate prompts and `(y/N)?` confirmations work directly inside a desktop modal without stdout buffering deadlocks.
- **Library & Cache Browser**: Matches ROMs against `db.xml` and `quickid.xml` using Skyscraper's exact SHA-1 cache ID rules, previews extensionless cached images and videos, edits metadata inline (`source="user"`), manages `priorities.xml`, and triggers `--cache` maintenance (`validate`, `vacuum`, `report:missing`, `purge`).
- **Visual `artwork.xml` Studio**: 3-pane compositor with live HTML5 Canvas preview (supporting nested `<layer>`s, alignment/scaling, drag-to-reposition, all 16 Skyscraper effects, built-in official presets, and real cached ROM assets) plus a synchronized Raw XML editor.
- **Configuration Editor (`config.ini`)**: Comment-preserving editor for `[main]`, `[<platform>]`, `[<frontend>]`, and `[<scraper>]` sections with masked `userCreds`, validation, and resolved effective path previews.
- **Skyscraper Binary & Diagnostics**: Auto-detects `Skyscraper` on `PATH` (or custom path), probes `--version` / `--buildinfo` / `--configinfo`, and resolves both legacy (`~/.skyscraper`) and XDG folder layouts.

## Bundled Skyscraper Sidecar

Release builds of Merdeka ship with a self-contained **Gemba/Skyscraper** (`3.21.2`) sidecar (`Skyscraper.app` with bundled Qt 6 frameworks on macOS, or `Skyscraper.AppImage` on Linux), so end users do not need to install Skyscraper or Qt separately.

For local development or packaging with the bundled sidecar, build or fetch it into `build/sidecar/<os>-<arch>/`:

```bash
./scripts/build-skyscraper.sh
```

- **macOS**: requires Qt 6 via Homebrew (`brew install qtbase`); compiles Skyscraper from source and bundles Qt dependencies with `macdeployqt`.
- **Linux**: downloads the official upstream `Skyscraper.AppImage` by default (pass `--from-source` to compile locally with `qmake6` instead).
- Set `SKYSCRAPER_XDG=1` to build/fetch the XDG directory layout variant, or `SKYSCRAPER_VERSION=<tag>` to override the pinned version.

Third-party license notices and GPLv3 compliance details are in [THIRD_PARTY_LICENSES/NOTICE.md](THIRD_PARTY_LICENSES/NOTICE.md).

## Development & Building

Prerequisites: Go 1.26+, Node.js 20+, and the [Wails v3 CLI](https://v3.wails.io/) (or run `mise run setup`):

```bash
mise run setup     # one-time: install wails3 CLI + frontend deps
mise run sidecar   # build (macOS, requires brew install qtbase) or fetch (Linux) Skyscraper
mise run dev       # live-reload desktop app
mise run build     # production binary
mise run package   # native .app bundle / Linux packages
mise run dmg       # macOS .dmg installer (includes bundled Skyscraper)
mise run test      # Go race tests + go vet + TypeScript check
```
