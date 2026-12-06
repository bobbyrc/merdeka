# merdeka — Skyscraper GUI Implementation Plan

## Phase 0: Foundation & Tooling
- [x] Research Gemba/Skyscraper source (CLI flags, `config.ini`, `peas.json`, cache XML & SHA-1, interactive PTY protocol, `artwork.xml` compositor & 16 effects)
- [x] Copy embedded fallback assets (`peas.json`, `artwork.xml` presets)
- [x] Install `wails3` v3.1.0 CLI and scaffold Go module + React/TS/Vite/Tailwind v4 frontend

## Phase 1: Go Backend Core Packages (Parallel)
- [x] `internal/appconfig` & `internal/skyscraper`: app settings persistence, Skyscraper binary auto-detect & probing (`--version`, `--buildinfo`, `--configinfo`), XDG/legacy folder resolution, `peas.json`/`peas_local.json` loader, scrapers & frontends registry + tests
- [x] `internal/configini`: comment-preserving `config.ini` parser & writer, complete Gemba/Skyscraper key schema & section validation, secret masking metadata + tests
- [x] `internal/cache`: exact `NameTools::getCacheId` SHA-1 hashing, `db.xml`/`quickid.xml`/`priorities.xml` read/write, ROM scanner (scraped/partial/missing), metadata editor (`source="user"`), resource deletion + tests
- [x] `internal/artwork`: `artwork.xml` parser/serializer/validator for `<output>`, nested `<layer>`, and all 16 effects, embedded official presets, `resources/` scanner + tests
- [x] `internal/runner`: CLI arg builder (with sanitized display preview), PTY execution (`creack/pty` + `NO_COLOR=1`), real-time progress/stats parser, interactive match picker & `(y/N)?` confirm prompt parser/responder, graceful `SIGINT` cancel + tests

## Phase 2: Wails v3 Services, Media Server & Bindings
- [x] Implement `services/` (`system`, `config`, `runner`, `cache`, `artwork`) and `main.go` with `/media/` HTTP middleware (path-traversal safe)
- [x] Generate TypeScript bindings (`wails3 generate bindings -ts`) and verify `go build ./...` & `go test ./...`

## Phase 3: Frontend Desktop UI (Parallel)
- [x] Design system, Tailwind v4 theme, App shell, Sidebar, StatusBar, `InteractivePromptModal`, `PathPicker`, `SettingsView`
- [x] `RunnerView`: Scrape & Generate runner, platform/module/frontend controls, flags, live CLI preview, progress & log stream
- [x] `LibraryView`: ROM coverage list, search/filters, media gallery & video player, inline metadata editor, `priorities.xml` editor, cache maintenance actions
- [x] `ArtworkView`: 3-pane visual `artwork.xml` studio with live HTML5 Canvas compositor (all 16 effects, drag/resize, zoom/grid, sample or cached media) + raw XML view
- [x] `ConfigView`: Section-based `config.ini` editor (`[main]`, platforms, frontends, scrapers), masked `userCreds`, path pickers, raw INI view

## Phase 4: Verification & Defect Review
- [x] Full frontend production build (`npm run build`) and Go/Wails desktop build + `go test -race ./...`
- [x] Independent defect review on codebase, confirm findings, fix any confirmed bugs, and re-verify

## Phase 5: Universal Discovery, Bundled Sidecar & UX Polish
- [x] `internal/discovery`: removable drive detection, CFW/handheld layout auto-detection (ES-DE, Batocera/Knulli/Rocknix, OnionOS, GarlicOS, muOS, RetroArch, Pegasus, EmulationStation, RetroBat), ROM folder scanner with hyphenated/alias mapping (`tg-cd` → `pcenginecd`, `n3ds` → `3ds`, etc.), ES-DE system folder name preservation
- [x] `internal/runner/batch.go`: sequential/pipelined multi-platform batch orchestration, OnionOS/GarlicOS `Imgs/` sync, portable `--flags relative` gamelist generation, unanchored game progress/activity feed parsing
- [x] Bundled Gemba/Skyscraper 3.21.2 sidecar (`scripts/build-skyscraper.sh`, macOS Qt6 `qtbase` + `macdeployqt`, Linux AppImage, GPLv3 `THIRD_PARTY_LICENSES/`, GitHub Actions release workflow, `mise.toml` tasks)
- [x] Scrape Studio (`QuickScrapeView`), ScreenScraper login tester (`internal/skyscraper/authcheck.go`), Artwork Studio 2.0 (17 presets, 3D gamebox preview, snap guides, Undo/Redo, Simple/Pro inspector), and Advanced views (`RunnerView`, `ConfigView`, `SettingsView`) polish

## Review Summary
- Verified `go test -race -count=1 ./...` (all 8 Go packages passing), `go vet ./...`, `cd frontend && npx tsc --noEmit`, and `npm --prefix frontend run build` (0 TypeScript errors, clean production Vite bundle).
- Independent backend & frontend defect reviews surfaced 5 backend defects (symlink escape on cache delete, PTY `Respond` event ordering, process-group `Cancel` / PID-reuse safety, `CacheService` mutation mutex, `configini` trailing-backslash escaping) and 10 frontend defects (tab-switch state preservation, startup hydration race, `LibraryView` override reset & dirty guard, `ConfigView` secret masking in custom keys & stale path cancel, `ArtworkView` initial Fit zoom `ResizeObserver`, debounced validation, comment-preserving raw XML toggle, failed image cache eviction, clearable effect inputs); all confirmed defects were fixed with regression tests.
- Fixed real-world ES-DE scraping bugs found on Retroid Pocket Duo testing: ES-DE `gamelists/` and `downloaded_media/` now key off the actual ROM folder name (`n3ds`, `tg-cd`, `tg16`, `genesis`) instead of Skyscraper's internal platform ID, and batch generation always passes `--flags relative` for portable `./...` gamelist paths.
