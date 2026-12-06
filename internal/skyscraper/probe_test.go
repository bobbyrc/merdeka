package skyscraper

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"testing"
)

func writeFakeExecutable(t *testing.T, dir, name, script string) string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("MkdirAll(%s) error = %v", dir, err)
	}
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatalf("WriteFile(%s) error = %v", path, err)
	}
	return path
}

func TestDetectBinary(t *testing.T) {
	t.Run("prefers configured executable path", func(t *testing.T) {
		dir := t.TempDir()
		bin := writeFakeExecutable(t, dir, "custom-skyscraper", "#!/bin/sh\necho ok\n")
		if got := DetectBinary(bin); got != bin {
			t.Fatalf("DetectBinary(%q) = %q, want %q", bin, got, bin)
		}
	})

	t.Run("rejects non-executable configured file and falls back to PATH", func(t *testing.T) {
		dir := t.TempDir()
		nonExec := filepath.Join(dir, "not-exec")
		if err := os.WriteFile(nonExec, []byte("#!/bin/sh\n"), 0o644); err != nil {
			t.Fatalf("WriteFile() error = %v", err)
		}

		pathDir := filepath.Join(dir, "pathbin")
		onPath := writeFakeExecutable(t, pathDir, "skyscraper", "#!/bin/sh\necho ok\n")
		t.Setenv("PATH", pathDir)

		got := DetectBinary(nonExec)
		gotInfo, err := os.Stat(got)
		if err != nil {
			t.Fatalf("Stat(%q) error = %v", got, err)
		}
		wantInfo, err := os.Stat(onPath)
		if err != nil {
			t.Fatalf("Stat(%q) error = %v", onPath, err)
		}
		if !os.SameFile(gotInfo, wantInfo) {
			t.Fatalf("DetectBinary(%q) = %q, want same file as %q", nonExec, got, onPath)
		}
	})

	t.Run("checks home bin candidate when not on PATH", func(t *testing.T) {
		home := t.TempDir()
		t.Setenv("HOME", home)
		t.Setenv("PATH", t.TempDir())

		homeBin := writeFakeExecutable(t, filepath.Join(home, ".local", "bin"), "Skyscraper", "#!/bin/sh\n")
		if got := DetectBinary(""); got != homeBin {
			t.Fatalf("DetectBinary(\"\") = %q, want %q", got, homeBin)
		}
	})
}

func TestProbeBinaryMissing(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("PATH", t.TempDir())
	t.Setenv("XDG_CONFIG_HOME", "")

	// Create legacy ~/.skyscraper so ResolveFolders detects it even when binary is missing.
	legacyDir := filepath.Join(home, ".skyscraper")
	if err := os.MkdirAll(legacyDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}

	info := ProbeBinary(context.Background(), "/nonexistent/Skyscraper")
	if info.Found {
		t.Fatalf("Found = true, want false")
	}
	if info.Error == "" {
		t.Fatal("Error is empty, want non-empty message")
	}
	if info.Folders.Config != legacyDir || info.Folders.IsXDG {
		t.Fatalf("Folders = %+v, want legacy dir %q with IsXDG=false", info.Folders, legacyDir)
	}
}

func TestProbeBinaryFakeScript(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", "")
	t.Setenv("XDG_CACHE_HOME", "")
	t.Setenv("XDG_DATA_HOME", "")
	t.Setenv("XDG_STATE_HOME", "")

	binDir := t.TempDir()
	script := `#!/bin/sh
if [ "$NO_COLOR" != "1" ]; then
  echo "missing NO_COLOR=1" >&2
  exit 1
fi
case "$1" in
  --version)
    printf "\033[1;32mSkyscraper 3.16.0\033[0m\n"
    ;;
  --buildinfo)
    printf "Qt 6.7.2\nFeatures: XDG\n"
    ;;
  --configinfo)
    printf "Config folder   : %s/.config/skyscraper\n" "$HOME"
    printf "Cache folder    : %s/.cache/skyscraper\n" "$HOME"
    printf "Import folder   : %s/.local/share/skyscraper/import\n" "$HOME"
    printf "Resources folder: %s/.local/share/skyscraper/resources\n" "$HOME"
    printf "Reports folder  : %s/.local/state/skyscraper/reports\n" "$HOME"
    printf "Log folder      : %s/.local/state/skyscraper\n" "$HOME"
    ;;
esac
`
	bin := writeFakeExecutable(t, binDir, "Skyscraper", script)

	info := ProbeBinary(context.Background(), bin)
	if !info.Found {
		t.Fatalf("Found = false, err = %q", info.Error)
	}
	if info.Error != "" {
		t.Fatalf("Error = %q, want empty", info.Error)
	}
	if info.Version != "3.16.0" {
		t.Fatalf("Version = %q, want %q", info.Version, "3.16.0")
	}
	if info.BuildInfo == "" || info.ConfigInfo == "" {
		t.Fatalf("expected non-empty BuildInfo and ConfigInfo: %+v", info)
	}
	if !info.Folders.IsXDG {
		t.Fatalf("Folders.IsXDG = false, want true")
	}
	wantCfg := filepath.Join(home, ".config", "skyscraper")
	if info.Folders.Config != wantCfg {
		t.Fatalf("Folders.Config = %q, want %q", info.Folders.Config, wantCfg)
	}
	wantRes := filepath.Join(home, ".local", "share", "skyscraper", "resources")
	if info.Folders.Resource != wantRes {
		t.Fatalf("Folders.Resource = %q, want %q", info.Folders.Resource, wantRes)
	}
}

func TestProbeBinaryBuildInfoXDGInference(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", "")

	bin := writeFakeExecutable(t, t.TempDir(), "Skyscraper", `#!/bin/sh
case "$1" in
  --version) echo "Skyscraper 3.14.0" ;;
  --buildinfo) echo "Qt 6.5.0 (XDG enabled)" ;;
  --configinfo) exit 0 ;;
esac
`)

	info := ProbeBinary(context.Background(), bin)
	if !info.Found {
		t.Fatalf("Found = false, want true")
	}
	if !info.Folders.IsXDG {
		t.Fatalf("Folders.IsXDG = false, want true when --buildinfo mentions XDG and ~/.skyscraper absent")
	}
}

func TestFindBundledBinaryFrom(t *testing.T) {
	t.Run("macOS app Resources bundle", func(t *testing.T) {
		root := t.TempDir()
		exePath := filepath.Join(root, "Merdeka.app", "Contents", "MacOS", "Merdeka")
		want := writeFakeExecutable(
			t,
			filepath.Join(root, "Merdeka.app", "Contents", "Resources", "skyscraper", "Skyscraper.app", "Contents", "MacOS"),
			"Skyscraper",
			"#!/bin/sh\n",
		)
		// Also create fallback flat binary to verify .app takes precedence.
		writeFakeExecutable(
			t,
			filepath.Join(root, "Merdeka.app", "Contents", "Resources", "skyscraper"),
			"Skyscraper",
			"#!/bin/sh\n",
		)

		got := findBundledBinaryFrom(exePath, "", "darwin", "arm64")
		if got != want {
			t.Fatalf("findBundledBinaryFrom() = %q, want %q", got, want)
		}
	})

	t.Run("Linux AppImage bundle", func(t *testing.T) {
		root := t.TempDir()
		exePath := filepath.Join(root, "merdeka")
		want := writeFakeExecutable(
			t,
			filepath.Join(root, "skyscraper"),
			"Skyscraper.AppImage",
			"#!/bin/sh\n",
		)

		got := findBundledBinaryFrom(exePath, "", "linux", "amd64")
		if got != want {
			t.Fatalf("findBundledBinaryFrom() = %q, want %q", got, want)
		}
	})

	t.Run("Linux lib bundle", func(t *testing.T) {
		root := t.TempDir()
		exePath := filepath.Join(root, "usr", "bin", "merdeka")
		want := writeFakeExecutable(
			t,
			filepath.Join(root, "usr", "lib", "merdeka", "skyscraper"),
			"Skyscraper.AppImage",
			"#!/bin/sh\n",
		)

		got := findBundledBinaryFrom(exePath, "", "linux", "amd64")
		if got != want {
			t.Fatalf("findBundledBinaryFrom() = %q, want %q", got, want)
		}
	})

	t.Run("local dev build/sidecar workspace", func(t *testing.T) {
		cwd := t.TempDir()
		want := writeFakeExecutable(
			t,
			filepath.Join(cwd, "build", "sidecar", "darwin-arm64", "Skyscraper.app", "Contents", "MacOS"),
			"Skyscraper",
			"#!/bin/sh\n",
		)
		// Also create flat binary to verify .app takes precedence.
		writeFakeExecutable(
			t,
			filepath.Join(cwd, "build", "sidecar", "darwin-arm64"),
			"Skyscraper",
			"#!/bin/sh\n",
		)

		got := findBundledBinaryFrom("", cwd, "darwin", "arm64")
		if got != want {
			t.Fatalf("findBundledBinaryFrom() = %q, want %q", got, want)
		}
	})

	t.Run("local dev Linux AppImage in build/sidecar", func(t *testing.T) {
		cwd := t.TempDir()
		want := writeFakeExecutable(
			t,
			filepath.Join(cwd, "build", "sidecar", "linux-amd64"),
			"Skyscraper.AppImage",
			"#!/bin/sh\n",
		)

		got := findBundledBinaryFrom("", cwd, "linux", "amd64")
		if got != want {
			t.Fatalf("findBundledBinaryFrom() = %q, want %q", got, want)
		}
	})

	t.Run("ignores non-executable candidate and returns empty when missing", func(t *testing.T) {
		cwd := t.TempDir()
		sidecarDir := filepath.Join(cwd, "build", "sidecar", "linux-amd64")
		if err := os.MkdirAll(sidecarDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(sidecarDir, "Skyscraper"), []byte("#!/bin/sh\n"), 0o644); err != nil {
			t.Fatal(err)
		}

		if got := findBundledBinaryFrom("", cwd, "linux", "amd64"); got != "" {
			t.Fatalf("findBundledBinaryFrom() = %q, want empty for non-executable file", got)
		}
	})
}

func TestDetectBinaryWithSource(t *testing.T) {
	t.Run("precedence custom > bundled > system > none", func(t *testing.T) {
		workspace := t.TempDir()
		t.Chdir(workspace)

		home := t.TempDir()
		t.Setenv("HOME", home)
		pathDir := t.TempDir()
		t.Setenv("PATH", pathDir)

		systemBin := writeFakeExecutable(t, pathDir, "Skyscraper", "#!/bin/sh\necho system\n")
		bundledBin := writeFakeExecutable(
			t,
			filepath.Join(workspace, "build", "sidecar", runtime.GOOS+"-"+runtime.GOARCH),
			"Skyscraper",
			"#!/bin/sh\necho bundled\n",
		)
		customBin := writeFakeExecutable(t, t.TempDir(), "Skyscraper", "#!/bin/sh\necho custom\n")

		// 1. Custom wins over bundled and system.
		gotPath, gotSource := DetectBinaryWithSource(customBin)
		if gotPath != customBin || gotSource != "custom" {
			t.Fatalf("DetectBinaryWithSource(custom) = (%q, %q), want (%q, %q)", gotPath, gotSource, customBin, "custom")
		}

		// 2. Non-executable custom or empty falls back to bundled over system.
		gotPath, gotSource = DetectBinaryWithSource("/nonexistent/Skyscraper")
		if gotPath != bundledBin || gotSource != "bundled" {
			t.Fatalf("DetectBinaryWithSource(missing) = (%q, %q), want (%q, %q)", gotPath, gotSource, bundledBin, "bundled")
		}
		gotPath, gotSource = DetectBinaryWithSource("")
		if gotPath != bundledBin || gotSource != "bundled" {
			t.Fatalf("DetectBinaryWithSource(\"\") = (%q, %q), want (%q, %q)", gotPath, gotSource, bundledBin, "bundled")
		}

		// 3. Without bundled, falls back to system.
		if err := os.Remove(bundledBin); err != nil {
			t.Fatal(err)
		}
		gotPath, gotSource = DetectBinaryWithSource("")
		if gotSource != "system" {
			t.Fatalf("DetectBinaryWithSource(\"\") source = %q, want %q (path=%q)", gotSource, "system", gotPath)
		}
		gotInfo, err := os.Stat(gotPath)
		if err != nil {
			t.Fatalf("Stat(%q) error = %v", gotPath, err)
		}
		sysInfo, err := os.Stat(systemBin)
		if err != nil {
			t.Fatalf("Stat(%q) error = %v", systemBin, err)
		}
		if !os.SameFile(gotInfo, sysInfo) {
			t.Fatalf("DetectBinaryWithSource(\"\") path = %q, want same file as %q", gotPath, systemBin)
		}

		// 4. Without custom, bundled, or PATH/home system binary, returns none (unless host has global install).
		if err := os.Remove(systemBin); err != nil {
			t.Fatal(err)
		}
		gotPath, gotSource = DetectBinaryWithSource("")
		if gotPath == "" && gotSource != "none" {
			t.Fatalf("DetectBinaryWithSource(\"\") = (%q, %q), want (\"\", \"none\")", gotPath, gotSource)
		}
	})
}

func TestProbeBinarySourceAndBundledPath(t *testing.T) {
	workspace := t.TempDir()
	t.Chdir(workspace)

	home := t.TempDir()
	t.Setenv("HOME", home)
	pathDir := t.TempDir()
	t.Setenv("PATH", pathDir)

	fakeScript := "#!/bin/sh\ncase \"$1\" in\n  --version) echo \"Skyscraper 3.17.0\" ;;\n  --buildinfo) echo \"Qt 6.7.2\" ;;\n  --configinfo) exit 0 ;;\nesac\n"
	bundledBin := writeFakeExecutable(
		t,
		filepath.Join(workspace, "build", "sidecar", runtime.GOOS+"-"+runtime.GOARCH),
		"Skyscraper",
		fakeScript,
	)
	customBin := writeFakeExecutable(t, t.TempDir(), "custom-skyscraper", fakeScript)

	t.Run("empty path resolves bundled and sets source and bundledPath", func(t *testing.T) {
		info := ProbeBinary(context.Background(), "")
		if !info.Found {
			t.Fatalf("Found = false, err = %q", info.Error)
		}
		if info.Source != "bundled" {
			t.Fatalf("Source = %q, want %q", info.Source, "bundled")
		}
		if info.BundledPath != bundledBin {
			t.Fatalf("BundledPath = %q, want %q", info.BundledPath, bundledBin)
		}
		if info.Path != bundledBin {
			t.Fatalf("Path = %q, want %q", info.Path, bundledBin)
		}
	})

	t.Run("explicit bundled path sets source bundled", func(t *testing.T) {
		info := ProbeBinary(context.Background(), bundledBin)
		if !info.Found || info.Source != "bundled" || info.BundledPath != bundledBin {
			t.Fatalf("ProbeBinary(bundled) = %+v", info)
		}
	})

	t.Run("explicit custom path sets source custom and retains bundledPath", func(t *testing.T) {
		info := ProbeBinary(context.Background(), customBin)
		if !info.Found {
			t.Fatalf("Found = false, err = %q", info.Error)
		}
		if info.Source != "custom" {
			t.Fatalf("Source = %q, want %q", info.Source, "custom")
		}
		if info.BundledPath != bundledBin {
			t.Fatalf("BundledPath = %q, want %q", info.BundledPath, bundledBin)
		}
	})

	t.Run("missing explicit path sets source none and retains bundledPath", func(t *testing.T) {
		info := ProbeBinary(context.Background(), "/nonexistent/Skyscraper")
		if info.Found {
			t.Fatal("Found = true, want false")
		}
		if info.Source != "none" {
			t.Fatalf("Source = %q, want %q", info.Source, "none")
		}
		if info.BundledPath != bundledBin {
			t.Fatalf("BundledPath = %q, want %q", info.BundledPath, bundledBin)
		}
	})

	t.Run("system fallback without bundled sets source system and empty bundledPath", func(t *testing.T) {
		if err := os.Remove(bundledBin); err != nil {
			t.Fatal(err)
		}
		sysBin := writeFakeExecutable(t, pathDir, "Skyscraper", fakeScript)

		info := ProbeBinary(context.Background(), "")
		if !info.Found {
			t.Fatalf("Found = false, err = %q", info.Error)
		}
		if info.Source != "system" {
			t.Fatalf("Source = %q, want %q", info.Source, "system")
		}
		if info.BundledPath != "" {
			t.Fatalf("BundledPath = %q, want empty", info.BundledPath)
		}
		gotInfo, err := os.Stat(info.Path)
		if err != nil {
			t.Fatal(err)
		}
		sysInfo, err := os.Stat(sysBin)
		if err != nil {
			t.Fatal(err)
		}
		if !os.SameFile(gotInfo, sysInfo) {
			t.Fatalf("Path = %q, want same file as %q", info.Path, sysBin)
		}
	})
}

func TestResolveFolders(t *testing.T) {
	t.Run("fallback prefers legacy when ~/.skyscraper exists", func(t *testing.T) {
		home := t.TempDir()
		t.Setenv("XDG_CONFIG_HOME", "")
		if err := os.MkdirAll(filepath.Join(home, ".skyscraper"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(filepath.Join(home, ".config", "skyscraper"), 0o755); err != nil {
			t.Fatal(err)
		}

		f := ResolveFolders("", home)
		if f.IsXDG {
			t.Fatalf("IsXDG = true, want false when ~/.skyscraper exists")
		}
		if f.Config != filepath.Join(home, ".skyscraper") {
			t.Fatalf("Config = %q", f.Config)
		}
		if f.Cache != filepath.Join(home, ".skyscraper", "cache") {
			t.Fatalf("Cache = %q", f.Cache)
		}
		if f.Resource != filepath.Join(home, ".skyscraper", "resources") {
			t.Fatalf("Resource = %q", f.Resource)
		}
		if f.Report != filepath.Join(home, ".skyscraper", "reports") {
			t.Fatalf("Report = %q", f.Report)
		}
		if f.Log != filepath.Join(home, ".skyscraper") {
			t.Fatalf("Log = %q", f.Log)
		}
	})

	t.Run("fallback uses XDG when XDG config dir exists and ~/.skyscraper does not", func(t *testing.T) {
		home := t.TempDir()
		xdgCfg := filepath.Join(t.TempDir(), "xdg-config")
		t.Setenv("XDG_CONFIG_HOME", xdgCfg)
		t.Setenv("XDG_CACHE_HOME", "")
		t.Setenv("XDG_DATA_HOME", "")
		t.Setenv("XDG_STATE_HOME", "")

		if err := os.MkdirAll(filepath.Join(xdgCfg, "skyscraper"), 0o755); err != nil {
			t.Fatal(err)
		}

		f := ResolveFolders("", home)
		if !f.IsXDG {
			t.Fatalf("IsXDG = false, want true")
		}
		if f.Config != filepath.Join(xdgCfg, "skyscraper") {
			t.Fatalf("Config = %q, want %q", f.Config, filepath.Join(xdgCfg, "skyscraper"))
		}
		if f.Cache != filepath.Join(home, ".cache", "skyscraper") {
			t.Fatalf("Cache = %q", f.Cache)
		}
		if f.Import != filepath.Join(home, ".local", "share", "skyscraper", "import") {
			t.Fatalf("Import = %q", f.Import)
		}
		if f.Resource != filepath.Join(home, ".local", "share", "skyscraper", "resources") {
			t.Fatalf("Resource = %q", f.Resource)
		}
		if f.Report != filepath.Join(home, ".local", "state", "skyscraper", "reports") {
			t.Fatalf("Report = %q", f.Report)
		}
		if f.Log != filepath.Join(home, ".local", "state", "skyscraper") {
			t.Fatalf("Log = %q", f.Log)
		}
	})

	t.Run("fallback defaults to legacy when neither exists", func(t *testing.T) {
		home := t.TempDir()
		t.Setenv("XDG_CONFIG_HOME", "")

		f := ResolveFolders("", home)
		if f.IsXDG {
			t.Fatalf("IsXDG = true, want false")
		}
		if f.Config != filepath.Join(home, ".skyscraper") {
			t.Fatalf("Config = %q", f.Config)
		}
	})

	t.Run("parses configinfo output with tilde and custom paths", func(t *testing.T) {
		home := t.TempDir()
		out := `
Config folder: ~/.skyscraper
Cache folder: /mnt/fast/cache
Import folder: ~/.skyscraper/import
Resources folder: ~/.skyscraper/resources
Reports folder: ~/.skyscraper/reports
Log folder: ~/.skyscraper
`
		f := ResolveFolders(out, home)
		if f.IsXDG {
			t.Fatalf("IsXDG = true, want false")
		}
		if f.Cache != "/mnt/fast/cache" {
			t.Fatalf("Cache = %q, want /mnt/fast/cache", f.Cache)
		}
		if f.Config != filepath.Join(home, ".skyscraper") {
			t.Fatalf("Config = %q", f.Config)
		}
	})
}

func TestLoadPlatformsAndOverrides(t *testing.T) {
	base, err := LoadPlatforms("")
	if err != nil {
		t.Fatalf("LoadPlatforms(\"\") error = %v", err)
	}
	if len(base) == 0 {
		t.Fatal("LoadPlatforms(\"\") returned empty slice")
	}
	if !sort.SliceIsSorted(base, func(i, j int) bool { return base[i].ID < base[j].ID }) {
		t.Fatal("platforms are not sorted alphabetically by ID")
	}

	var foundSNES bool
	for _, p := range base {
		if p.ID == "snes" {
			foundSNES = true
			if len(p.Formats) == 0 {
				t.Fatal("snes has no formats")
			}
		}
	}
	if !foundSNES {
		t.Fatal("expected snes in embedded peas.json")
	}

	// Overlay peas.json then peas_local.json per-key.
	cfgDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(cfgDir, "peas.json"), []byte(`{
  "snes": {"aliases": ["from-peas"], "formats": ["*.sfc"], "retroarch_dbname": "SNES-PEAS"},
  "custom_one": {"aliases": [], "formats": ["*.c1"]}
}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cfgDir, "peas_local.json"), []byte(`{
  "snes": {"aliases": ["from-local"], "formats": ["*.smc"], "retroarch_dbname": "SNES-LOCAL"},
  "custom_two": {"formats": ["*.c2"]}
}`), 0o600); err != nil {
		t.Fatal(err)
	}

	overlaid, err := LoadPlatforms(cfgDir)
	if err != nil {
		t.Fatalf("LoadPlatforms(cfgDir) error = %v", err)
	}

	byID := make(map[string]Platform, len(overlaid))
	for _, p := range overlaid {
		byID[p.ID] = p
	}

	snes, ok := byID["snes"]
	if !ok {
		t.Fatal("snes missing after overlay")
	}
	if snes.RetroArchDBName != "SNES-LOCAL" || len(snes.Formats) != 1 || snes.Formats[0] != "*.smc" {
		t.Fatalf("snes override mismatch: %+v", snes)
	}
	if _, ok := byID["custom_one"]; !ok {
		t.Fatal("custom_one from peas.json missing")
	}
	customTwo, ok := byID["custom_two"]
	if !ok {
		t.Fatal("custom_two from peas_local.json missing")
	}
	if customTwo.Aliases == nil {
		t.Fatal("custom_two.Aliases should be non-nil empty slice")
	}
}

func TestListScrapersAndFrontends(t *testing.T) {
	scrapers := ListScrapers()
	if len(scrapers) != 10 {
		t.Fatalf("len(ListScrapers()) = %d, want 10", len(scrapers))
	}
	wantScrapers := []string{
		"screenscraper", "thegamesdb", "igdb", "mobygames", "arcadedb",
		"openretro", "worldofspectrum", "import", "gamebase", "esgamelist",
	}
	for i, id := range wantScrapers {
		if scrapers[i].ID != id {
			t.Fatalf("scrapers[%d].ID = %q, want %q", i, scrapers[i].ID, id)
		}
	}

	frontends := ListFrontends()
	if len(frontends) != 7 {
		t.Fatalf("len(ListFrontends()) = %d, want 7", len(frontends))
	}
	wantExtra := map[string]string{
		"attractmode": "Emulator (-e)",
		"pegasus":     "Launch Command (-e)",
		"retroarch":   "Core Path;Core Name (-e)",
	}
	for _, fe := range frontends {
		if want, ok := wantExtra[fe.ID]; ok && fe.ExtraLabel != want {
			t.Fatalf("frontend %q ExtraLabel = %q, want %q", fe.ID, fe.ExtraLabel, want)
		}
	}
}
