package services

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/bobbyrc/merdeka/internal/appconfig"
	"github.com/bobbyrc/merdeka/internal/configini"
	"github.com/bobbyrc/merdeka/internal/runner"
)

func newTestSystemService(t *testing.T, settings appconfig.Settings) *SystemService {
	t.Helper()
	xdg := filepath.Join(t.TempDir(), "xdg-config")
	t.Setenv("XDG_CONFIG_HOME", xdg)
	sys := NewSystemService()
	if _, err := sys.SaveSettings(settings); err != nil {
		t.Fatalf("SaveSettings() error = %v", err)
	}
	return sys
}

func TestConfigServiceScraperAuth(t *testing.T) {
	cfgPath := filepath.Join(t.TempDir(), "skyscraper", "config.ini")
	sys := newTestSystemService(t, appconfig.Settings{ConfigIniPath: cfgPath})
	cfg := NewConfigService(sys)

	// Missing config.ini reports not configured.
	st, err := cfg.GetScraperAuthStatus("screenscraper")
	if err != nil {
		t.Fatalf("GetScraperAuthStatus(missing) error = %v", err)
	}
	if st.Configured || st.Username != "" {
		t.Fatalf("GetScraperAuthStatus(missing) = %+v, want Configured=false", st)
	}

	// Preserve existing comments and keys in config.ini.
	initial := "# Keep me\n[screenscraper]\nthreads=4\n"
	if err := os.MkdirAll(filepath.Dir(cfgPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cfgPath, []byte(initial), 0o600); err != nil {
		t.Fatal(err)
	}

	// Save user:pass and verify password is never returned.
	if err := cfg.SaveScraperCreds("screenscraper", "  alice:supersecret  "); err != nil {
		t.Fatalf("SaveScraperCreds(user:pass) error = %v", err)
	}
	st, err = cfg.GetScraperAuthStatus("screenscraper")
	if err != nil {
		t.Fatalf("GetScraperAuthStatus(user:pass) error = %v", err)
	}
	if !st.Configured || st.Username != "alice" {
		t.Fatalf("GetScraperAuthStatus(user:pass) = %+v, want Configured=true Username=alice", st)
	}

	rawBytes, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	rawText := string(rawBytes)
	if !strings.Contains(rawText, "# Keep me") || !strings.Contains(rawText, `threads="4"`) {
		t.Fatalf("SaveScraperCreds clobbered existing content:\n%s", rawText)
	}

	// Save API key without colon: Configured=true, Username="".
	if err := cfg.SaveScraperCreds("thegamesdb", "my-api-key-123"); err != nil {
		t.Fatalf("SaveScraperCreds(apikey) error = %v", err)
	}
	st, err = cfg.GetScraperAuthStatus("thegamesdb")
	if err != nil {
		t.Fatalf("GetScraperAuthStatus(apikey) error = %v", err)
	}
	if !st.Configured || st.Username != "" {
		t.Fatalf("GetScraperAuthStatus(apikey) = %+v, want Configured=true Username=\"\"", st)
	}

	// Clear credentials deletes userCreds while keeping other keys.
	if err := cfg.SaveScraperCreds("screenscraper", "   "); err != nil {
		t.Fatalf("SaveScraperCreds(clear) error = %v", err)
	}
	st, err = cfg.GetScraperAuthStatus("screenscraper")
	if err != nil {
		t.Fatalf("GetScraperAuthStatus(cleared) error = %v", err)
	}
	if st.Configured || st.Username != "" {
		t.Fatalf("GetScraperAuthStatus(cleared) = %+v, want Configured=false", st)
	}
	doc, err := cfg.Load()
	if err != nil {
		t.Fatal(err)
	}
	idx := findConfigSectionIndex(doc.Sections, "screenscraper")
	if idx < 0 || doc.Sections[idx].Values["threads"] != "4" {
		t.Fatalf("expected [screenscraper] threads=4 to remain, got %+v", doc.Sections)
	}
}

func TestDiscoveryService(t *testing.T) {
	sys := newTestSystemService(t, appconfig.Settings{})
	disc := NewDiscoveryService(sys)

	if drives := disc.ListDrives(); drives == nil {
		t.Fatal("ListDrives() returned nil slice")
	}
	layouts := disc.ListLayouts()
	if len(layouts) == 0 || layouts[0].ID != "auto" {
		t.Fatalf("ListLayouts() = %+v, want non-empty starting with auto", layouts)
	}

	root := t.TempDir()
	snesDir := filepath.Join(root, "roms", "snes")
	if err := os.MkdirAll(snesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(snesDir, "Chrono Trigger.sfc"), []byte("rom"), 0o644); err != nil {
		t.Fatal(err)
	}

	res, err := disc.ScanRoot(root, "batocera")
	if err != nil {
		t.Fatalf("ScanRoot() error = %v", err)
	}
	if res.DetectedLayout != "batocera" {
		t.Fatalf("DetectedLayout = %q, want batocera", res.DetectedLayout)
	}
	if res.TotalROMs != 1 || res.MappedCount != 1 {
		t.Fatalf("ScanRoot counts = (roms=%d, mapped=%d), want (1, 1)", res.TotalROMs, res.MappedCount)
	}
}

func TestRunnerServiceBatchConfigPathAndExecution(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	tmp := t.TempDir()
	argsOut := filepath.Join(tmp, "args.txt")
	fakeBin := filepath.Join(tmp, "fake-skyscraper")
	script := "#!/bin/sh\nprintf '%s\\n' \"$*\" >> " + argsOut + "\nexit 0\n"
	if err := os.WriteFile(fakeBin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}

	allResourcesArtwork := `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480">
    <layer resource="screenshot"/>
    <layer resource="cover"/>
    <layer resource="wheel"/>
    <layer resource="marquee"/>
    <layer resource="texture"/>
  </output>
</artwork>
`

	// Case 1: settings.ConfigIniPath empty -> req.ConfigPath remains empty (no -c passed).
	sysEmptyCfg := newTestSystemService(t, appconfig.Settings{
		BinaryPath:    fakeBin,
		ConfigIniPath: "",
	})
	defaultArtworkPath := filepath.Join(sysEmptyCfg.Folders().Config, "artwork.xml")
	if err := os.MkdirAll(filepath.Dir(defaultArtworkPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(defaultArtworkPath, []byte(allResourcesArtwork), 0o644); err != nil {
		t.Fatal(err)
	}
	runEmpty := NewRunnerService(sysEmptyCfg)
	if st := runEmpty.BatchStatus(); st.Running || st.CurrentStage != "idle" {
		t.Fatalf("initial BatchStatus() = %+v, want idle", st)
	}

	_, err := runEmpty.StartBatch(runner.BatchRequest{
		Items: []runner.BatchItem{{
			Platform:    "snes",
			FolderName:  "snes",
			InputFolder: filepath.Join(tmp, "roms", "snes"),
			ROMCount:    1,
		}},
		RunScrape: true,
		Scraper:   "screenscraper",
	})
	if err != nil {
		t.Fatalf("StartBatch(empty ConfigIniPath) error = %v", err)
	}
	waitBatchDone(t, runEmpty)

	out1, err := os.ReadFile(argsOut)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(out1), " -c ") {
		t.Fatalf("expected no -c flag when settings.ConfigIniPath is empty, got: %s", string(out1))
	}

	// Case 2: settings.ConfigIniPath set and req.ConfigPath empty -> filled from sys.ConfigIniPath().
	_ = os.Remove(argsOut)
	customCfg := filepath.Join(tmp, "custom", "config.ini")
	if err := os.MkdirAll(filepath.Dir(customCfg), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(filepath.Dir(customCfg), "artwork.xml"), []byte(allResourcesArtwork), 0o644); err != nil {
		t.Fatal(err)
	}
	sysWithCfg := newTestSystemService(t, appconfig.Settings{
		BinaryPath:    fakeBin,
		ConfigIniPath: customCfg,
	})
	runWithCfg := NewRunnerService(sysWithCfg)
	_, err = runWithCfg.StartBatch(runner.BatchRequest{
		Items: []runner.BatchItem{{
			Platform:    "snes",
			FolderName:  "snes",
			InputFolder: filepath.Join(tmp, "roms", "snes"),
			ROMCount:    1,
		}},
		RunScrape: true,
		Scraper:   "screenscraper",
	})
	if err != nil {
		t.Fatalf("StartBatch(with ConfigIniPath) error = %v", err)
	}
	waitBatchDone(t, runWithCfg)

	out2, err := os.ReadFile(argsOut)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(out2), "-c "+customCfg) {
		t.Fatalf("expected -c %s in command args, got: %s", customCfg, string(out2))
	}

	// CancelBatch when idle returns nil.
	if err := runWithCfg.CancelBatch(); err != nil {
		t.Fatalf("CancelBatch(idle) error = %v", err)
	}
}

type capturedRun struct {
	argsLine string
	cfgPath  string
	cfgMode  string
	cfgBody  string
}

func TestRunnerServiceArtworkDerivedOverlay(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	tmp := t.TempDir()
	captureDir := filepath.Join(tmp, "captures")
	if err := os.MkdirAll(captureDir, 0o755); err != nil {
		t.Fatal(err)
	}
	metaOut := filepath.Join(tmp, "invocations.log")
	fakeBin := filepath.Join(tmp, "fake-skyscraper")
	script := `#!/bin/sh
case "$1" in
  --version|--buildinfo|--configinfo) exit 0 ;;
esac
cfg=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "-c" ]; then
    cfg="$arg"
    break
  fi
  prev="$arg"
done
seq=0
while [ -e "` + captureDir + `/$seq.ini" ] || [ -e "` + captureDir + `/$seq.none" ]; do
  seq=$((seq + 1))
done
mode=""
if [ -n "$cfg" ] && [ -f "$cfg" ]; then
  mode=$(stat -f '%Lp' "$cfg" 2>/dev/null || stat -c '%a' "$cfg" 2>/dev/null)
  cp "$cfg" "` + captureDir + `/$seq.ini"
else
  touch "` + captureDir + `/$seq.none"
fi
printf '%s\t%s\t%s\t%s\n' "$seq" "$cfg" "$mode" "$*" >> "` + metaOut + `"
exit 0
`
	if err := os.WriteFile(fakeBin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}

	cfgDir := filepath.Join(tmp, "cfg")
	if err := os.MkdirAll(cfgDir, 0o755); err != nil {
		t.Fatal(err)
	}
	customCfg := filepath.Join(cfgDir, "config.ini")
	baseINI := "[screenscraper]\nuserCreds=\"alice:secret\"\n"
	if err := os.WriteFile(customCfg, []byte(baseINI), 0o600); err != nil {
		t.Fatal(err)
	}

	// Default artwork.xml (screenshot, cover, wheel, marquee using wheel) -> marquee and texture disabled.
	sys := newTestSystemService(t, appconfig.Settings{
		BinaryPath:    fakeBin,
		ConfigIniPath: customCfg,
	})
	svc := NewRunnerService(sys)

	// 1. StartBatch with RunScrape + RunGenerate using default artwork.xml.
	_, err := svc.StartBatch(runner.BatchRequest{
		Items: []runner.BatchItem{{
			Platform:    "snes",
			FolderName:  "snes",
			InputFolder: filepath.Join(tmp, "roms", "snes"),
			ROMCount:    1,
		}},
		RunScrape:   true,
		RunGenerate: true,
		Scraper:     "screenscraper",
	})
	if err != nil {
		t.Fatalf("StartBatch(default artwork) error = %v", err)
	}
	waitBatchDone(t, svc)

	runs := readCapturedRuns(t, metaOut, captureDir)
	if len(runs) != 2 {
		t.Fatalf("expected 2 runs (scrape + generate), got %d: %+v", len(runs), runs)
	}

	scrapeRun := runs[0]
	genRun := runs[1]
	if !strings.Contains(scrapeRun.argsLine, "-s screenscraper") {
		t.Fatalf("expected first run to be scrape, got: %s", scrapeRun.argsLine)
	}
	if scrapeRun.cfgPath == customCfg || scrapeRun.cfgPath == "" {
		t.Fatalf("expected scrape run to use temp overlay config, got: %q", scrapeRun.cfgPath)
	}
	if filepath.Dir(scrapeRun.cfgPath) != cfgDir {
		t.Fatalf("overlay dir = %q, want %q", filepath.Dir(scrapeRun.cfgPath), cfgDir)
	}
	if scrapeRun.cfgMode != "600" {
		t.Fatalf("overlay file mode = %q, want 600", scrapeRun.cfgMode)
	}
	overlayDoc := configini.Parse(scrapeRun.cfgBody, scrapeRun.cfgPath)
	ssIdx := findConfigSectionIndex(overlayDoc.Sections, "screenscraper")
	if ssIdx < 0 || overlayDoc.Sections[ssIdx].Values["userCreds"] != "alice:secret" {
		t.Fatalf("expected [screenscraper] userCreds preserved, got sections: %+v", overlayDoc.Sections)
	}
	mainIdx := findConfigSectionIndex(overlayDoc.Sections, "main")
	if mainIdx < 0 {
		t.Fatalf("expected [main] section in overlay, got: %+v", overlayDoc.Sections)
	}
	wantMain := map[string]string{
		"cacheCovers":      "true",
		"cacheScreenshots": "true",
		"cacheWheels":      "true",
		"cacheMarquees":    "false",
		"cacheTextures":    "false",
	}
	for k, want := range wantMain {
		if got := overlayDoc.Sections[mainIdx].Values[k]; got != want {
			t.Fatalf("overlay [main][%q] = %q, want %q", k, got, want)
		}
	}

	if genRun.cfgPath != customCfg {
		t.Fatalf("generate run used -c %q, want original %q", genRun.cfgPath, customCfg)
	}
	if strings.Contains(genRun.argsLine, scrapeRun.cfgPath) {
		t.Fatalf("generate run must not receive overlay path %q: %s", scrapeRun.cfgPath, genRun.argsLine)
	}
	waitFileRemoved(t, scrapeRun.cfgPath)

	// 2. Explicit user override in config.ini: [screenscraper] cacheTextures="true" is preserved.
	_ = os.Remove(metaOut)
	overrideINI := "[screenscraper]\nuserCreds=\"alice:secret\"\ncacheTextures=\"true\"\n"
	if err := os.WriteFile(customCfg, []byte(overrideINI), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err = svc.StartBatch(runner.BatchRequest{
		Items: []runner.BatchItem{{
			Platform:    "snes",
			FolderName:  "snes",
			InputFolder: filepath.Join(tmp, "roms", "snes"),
			ROMCount:    1,
		}},
		RunScrape: true,
		Scraper:   "screenscraper",
	})
	if err != nil {
		t.Fatalf("StartBatch(explicit override) error = %v", err)
	}
	waitBatchDone(t, svc)

	runs = readCapturedRuns(t, metaOut, captureDir)
	if len(runs) != 1 {
		t.Fatalf("expected 1 run, got %d", len(runs))
	}
	overrideRun := runs[0]
	if overrideRun.cfgPath == customCfg || overrideRun.cfgPath == "" {
		t.Fatalf("expected overlay config when cacheMarquees=false still applies, got: %q", overrideRun.cfgPath)
	}
	overrideDoc := configini.Parse(overrideRun.cfgBody, overrideRun.cfgPath)
	mainIdx = findConfigSectionIndex(overrideDoc.Sections, "main")
	ssIdx = findConfigSectionIndex(overrideDoc.Sections, "screenscraper")
	if mainIdx < 0 || ssIdx < 0 {
		t.Fatalf("missing expected sections in override overlay: %+v", overrideDoc.Sections)
	}
	if _, hasTex := overrideDoc.Sections[mainIdx].Values["cacheTextures"]; hasTex {
		t.Fatalf("expected [main] NOT to overwrite explicit cacheTextures override, got %q", overrideDoc.Sections[mainIdx].Values["cacheTextures"])
	}
	if got := overrideDoc.Sections[ssIdx].Values["cacheTextures"]; got != "true" {
		t.Fatalf("expected [screenscraper] cacheTextures=\"true\", got %q", got)
	}
	if got := overrideDoc.Sections[mainIdx].Values["cacheMarquees"]; got != "false" {
		t.Fatalf("expected [main] cacheMarquees=\"false\", got %q", got)
	}
	waitFileRemoved(t, overrideRun.cfgPath)

	// 3. Single-platform RunnerService.Start + PreviewCommand.
	_ = os.Remove(metaOut)
	if err := os.WriteFile(customCfg, []byte(baseINI), 0o600); err != nil {
		t.Fatal(err)
	}
	scrapeReq := runner.JobRequest{
		Mode:     "scrape",
		Platform: "snes",
		Scraper:  "screenscraper",
	}
	preview, err := svc.PreviewCommand(scrapeReq)
	if err != nil {
		t.Fatalf("PreviewCommand() error = %v", err)
	}
	if !strings.Contains(preview, "-c "+customCfg) || strings.Contains(preview, ".merdeka-scrape-") {
		t.Fatalf("PreviewCommand() = %q, want real config %q and never temp overlay", preview, customCfg)
	}

	if _, err := svc.Start(scrapeReq); err != nil {
		t.Fatalf("Start(scrape) error = %v", err)
	}
	waitJobDone(t, svc)

	runs = readCapturedRuns(t, metaOut, captureDir)
	if len(runs) != 1 {
		t.Fatalf("expected 1 single scrape run, got %d", len(runs))
	}
	singleScrape := runs[0]
	if singleScrape.cfgPath == customCfg || !strings.HasPrefix(filepath.Base(singleScrape.cfgPath), ".merdeka-scrape-") {
		t.Fatalf("Start(scrape) used -c %q, want .merdeka-scrape-*.ini overlay", singleScrape.cfgPath)
	}
	if singleScrape.cfgMode != "600" {
		t.Fatalf("single scrape overlay mode = %q, want 600", singleScrape.cfgMode)
	}
	waitFileRemoved(t, singleScrape.cfgPath)

	// Mode: "generate" must not create an overlay and must use original ConfigPath.
	_ = os.Remove(metaOut)
	if _, err := svc.Start(runner.JobRequest{
		Mode:     "generate",
		Platform: "snes",
	}); err != nil {
		t.Fatalf("Start(generate) error = %v", err)
	}
	waitJobDone(t, svc)

	runs = readCapturedRuns(t, metaOut, captureDir)
	if len(runs) != 1 {
		t.Fatalf("expected 1 single generate run, got %d", len(runs))
	}
	if runs[0].cfgPath != customCfg {
		t.Fatalf("Start(generate) used -c %q, want original %q", runs[0].cfgPath, customCfg)
	}

	leftovers, err := filepath.Glob(filepath.Join(cfgDir, ".merdeka-scrape-*"))
	if err != nil {
		t.Fatal(err)
	}
	if len(leftovers) != 0 {
		t.Fatalf("expected no leftover overlay files, found: %v", leftovers)
	}
}

func readCapturedRuns(t *testing.T, metaPath, captureDir string) []capturedRun {
	t.Helper()
	data, err := os.ReadFile(metaPath)
	if err != nil {
		t.Fatalf("read meta log %s: %v", metaPath, err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	runs := make([]capturedRun, 0, len(lines))
	for _, line := range lines {
		if strings.TrimSpace(line) == "" {
			continue
		}
		parts := strings.SplitN(line, "\t", 4)
		if len(parts) != 4 {
			t.Fatalf("malformed capture line: %q", line)
		}
		seq, cfgPath, cfgMode, argsLine := parts[0], parts[1], parts[2], parts[3]
		var body string
		iniPath := filepath.Join(captureDir, seq+".ini")
		if b, err := os.ReadFile(iniPath); err == nil {
			body = string(b)
		}
		runs = append(runs, capturedRun{
			argsLine: argsLine,
			cfgPath:  cfgPath,
			cfgMode:  cfgMode,
			cfgBody:  body,
		})
	}
	return runs
}

func waitJobDone(t *testing.T, svc *RunnerService) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if !svc.Status().Running {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for job to finish; status=%+v", svc.Status())
}

func waitBatchDone(t *testing.T, svc *RunnerService) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if !svc.BatchStatus().Running {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for batch to finish; status=%+v", svc.BatchStatus())
}

func waitFileRemoved(t *testing.T, path string) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		_, err := os.Stat(path)
		if errors.Is(err, os.ErrNotExist) {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("expected temporary overlay file %s to be deleted", path)
}

func TestRunnerServiceOverlayCleanupBackToBackAndRaceFree(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	tmp := t.TempDir()
	cfgDir := filepath.Join(tmp, "cfg")
	if err := os.MkdirAll(cfgDir, 0o755); err != nil {
		t.Fatal(err)
	}
	customCfg := filepath.Join(cfgDir, "config.ini")
	if err := os.WriteFile(customCfg, []byte("[screenscraper]\nuserCreds=\"alice:secret\"\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	gateFile := filepath.Join(tmp, "gate")
	startedFile := filepath.Join(tmp, "started")
	overlayCheckLog := filepath.Join(tmp, "overlay_check.log")
	fakeBin := filepath.Join(tmp, "fake-skyscraper")
	script := `#!/bin/sh
case "$1" in
  --version|--buildinfo|--configinfo) exit 0 ;;
esac
cfg=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "-c" ]; then
    cfg="$arg"
    break
  fi
  prev="$arg"
done
if [ -f "` + gateFile + `" ]; then
  touch "` + startedFile + `"
  while [ -f "` + gateFile + `" ]; do
    sleep 0.01
  done
fi
if [ -n "$cfg" ] && [ -f "$cfg" ]; then
  printf 'OK:%s\n' "$cfg" >> "` + overlayCheckLog + `"
else
  printf 'MISSING:%s\n' "$cfg" >> "` + overlayCheckLog + `"
fi
exit 0
`
	if err := os.WriteFile(fakeBin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}

	sys := newTestSystemService(t, appconfig.Settings{
		BinaryPath:    fakeBin,
		ConfigIniPath: customCfg,
	})
	svc := NewRunnerService(sys)

	// Hold job-1 open with gateFile so we can attempt a concurrent Start that fails
	// without disturbing job-1's overlay or leaking a new overlay.
	if err := os.WriteFile(gateFile, []byte("hold"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Start(runner.JobRequest{
		Mode:     "scrape",
		Platform: "snes",
		Scraper:  "screenscraper",
	}); err != nil {
		t.Fatalf("Start(job-1) error = %v", err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(startedFile); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := os.Stat(startedFile); err != nil {
		t.Fatalf("timed out waiting for job-1 to start")
	}

	if _, err := svc.Start(runner.JobRequest{
		Mode:     "scrape",
		Platform: "nes",
		Scraper:  "screenscraper",
	}); err == nil {
		t.Fatalf("expected concurrent Start to fail while job-1 is running")
	}

	_ = os.Remove(gateFile)
	waitJobDone(t, svc)

	// Run several back-to-back Start calls and back-to-back StartBatch calls.
	for i := 0; i < 4; i++ {
		if _, err := svc.Start(runner.JobRequest{
			Mode:     "scrape",
			Platform: "snes",
			Scraper:  "screenscraper",
		}); err != nil {
			t.Fatalf("back-to-back Start(%d) error = %v", i, err)
		}
		waitJobDone(t, svc)
	}

	for i := 0; i < 3; i++ {
		if _, err := svc.StartBatch(runner.BatchRequest{
			Items: []runner.BatchItem{{
				Platform:    "snes",
				FolderName:  "snes",
				InputFolder: filepath.Join(tmp, "roms", "snes"),
				ROMCount:    1,
			}},
			RunScrape: true,
			Scraper:   "screenscraper",
		}); err != nil {
			t.Fatalf("back-to-back StartBatch(%d) error = %v", i, err)
		}
		waitBatchDone(t, svc)
	}

	logBytes, err := os.ReadFile(overlayCheckLog)
	if err != nil {
		t.Fatalf("read overlayCheckLog: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(string(logBytes)), "\n")
	if len(lines) != 8 {
		t.Fatalf("expected 8 recorded runs, got %d:\n%s", len(lines), string(logBytes))
	}
	for _, line := range lines {
		if !strings.HasPrefix(line, "OK:") {
			t.Fatalf("expected every run to observe an intact overlay file, got %q", line)
		}
	}

	leftovers, err := filepath.Glob(filepath.Join(cfgDir, ".merdeka-scrape-*"))
	if err != nil {
		t.Fatal(err)
	}
	if len(leftovers) != 0 {
		t.Fatalf("expected no leaked overlay files, found: %v", leftovers)
	}

	// Verify out-of-order finish-before-bind cleanup still runs and leaves no stale map entries.
	cleanedJob := false
	svc.finishJobCleanup("synthetic-job")
	svc.bindJobCleanup("synthetic-job", func() { cleanedJob = true })
	if !cleanedJob {
		t.Fatalf("expected bindJobCleanup to run cleanup immediately when job already finished")
	}
	cleanedBatch := false
	svc.finishBatchCleanup("synthetic-batch")
	svc.bindBatchCleanup("synthetic-batch", func() { cleanedBatch = true })
	if !cleanedBatch {
		t.Fatalf("expected bindBatchCleanup to run cleanup immediately when batch already finished")
	}

	svc.mu.RLock()
	jobCleanupsLen := len(svc.jobCleanups)
	batchCleanupsLen := len(svc.batchCleanups)
	finishedBatchesLen := len(svc.finishedBatches)
	_, syntheticJobRemaining := svc.finishedJobs["synthetic-job"]
	svc.mu.RUnlock()
	if jobCleanupsLen != 0 || batchCleanupsLen != 0 || finishedBatchesLen != 0 || syntheticJobRemaining {
		t.Fatalf("unexpected remaining cleanup state: jobCleanups=%d batchCleanups=%d finishedBatches=%d syntheticJob=%v",
			jobCleanupsLen, batchCleanupsLen, finishedBatchesLen, syntheticJobRemaining)
	}
}

func TestRunnerServiceStartBlockedWhileBatchRunning(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	tmp := t.TempDir()
	gateFile := filepath.Join(tmp, "post-gate")
	if err := os.WriteFile(gateFile, []byte("hold"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Scrape exits immediately (so svc.manager becomes idle), while generate (running
	// on BatchManager's pipelined postMgr) blocks on gateFile.
	fakeBin := filepath.Join(tmp, "fake-skyscraper")
	script := `#!/bin/sh
case "$1" in
  --version|--buildinfo|--configinfo) exit 0 ;;
esac
is_scrape=0
for arg in "$@"; do
  if [ "$arg" = "-s" ]; then
    is_scrape=1
    break
  fi
done
if [ "$is_scrape" -eq 0 ]; then
  while [ -f "` + gateFile + `" ]; do
    sleep 0.01
  done
fi
exit 0
`
	if err := os.WriteFile(fakeBin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}

	sys := newTestSystemService(t, appconfig.Settings{
		BinaryPath: fakeBin,
	})
	svc := NewRunnerService(sys)

	_, err := svc.StartBatch(runner.BatchRequest{
		Items: []runner.BatchItem{
			{Platform: "snes", FolderName: "snes", InputFolder: filepath.Join(tmp, "roms", "snes"), ROMCount: 1},
			{Platform: "nes", FolderName: "nes", InputFolder: filepath.Join(tmp, "roms", "nes"), ROMCount: 1},
		},
		RunScrape:   true,
		RunGenerate: true,
		Scraper:     "screenscraper",
	})
	if err != nil {
		t.Fatalf("StartBatch() error = %v", err)
	}

	// Wait until scrape manager is idle while batch is still running pipelined post-processing.
	deadline := time.Now().Add(5 * time.Second)
	reachedWindow := false
	for time.Now().Before(deadline) {
		batchRunning := svc.BatchStatus().Running
		mgrRunning := svc.Status().Running
		if batchRunning && !mgrRunning {
			reachedWindow = true
			break
		}
		if !batchRunning {
			t.Fatalf("batch finished before reaching post-processing window")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !reachedWindow {
		_ = os.Remove(gateFile)
		t.Fatalf("timed out waiting for idle scrape manager during active batch")
	}

	if _, err := svc.Start(runner.JobRequest{
		Mode:     "scrape",
		Platform: "snes",
		Scraper:  "screenscraper",
	}); err == nil {
		_ = os.Remove(gateFile)
		t.Fatalf("expected RunnerService.Start to fail while batch is running")
	}

	_ = os.Remove(gateFile)
	waitBatchDone(t, svc)

	if _, err := svc.Start(runner.JobRequest{
		Mode:     "generate",
		Platform: "snes",
	}); err != nil {
		t.Fatalf("expected RunnerService.Start to succeed after batch finished, got %v", err)
	}
	waitJobDone(t, svc)
}

func TestRunnerServicePerPlatformArtworkXMLOverride(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	tmp := t.TempDir()
	captureDir := filepath.Join(tmp, "captures")
	if err := os.MkdirAll(captureDir, 0o755); err != nil {
		t.Fatal(err)
	}
	metaOut := filepath.Join(tmp, "invocations.log")
	fakeBin := filepath.Join(tmp, "fake-skyscraper")
	script := `#!/bin/sh
case "$1" in
  --version|--buildinfo|--configinfo) exit 0 ;;
esac
cfg=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "-c" ]; then
    cfg="$arg"
    break
  fi
  prev="$arg"
done
seq=0
while [ -e "` + captureDir + `/$seq.ini" ] || [ -e "` + captureDir + `/$seq.none" ]; do
  seq=$((seq + 1))
done
if [ -n "$cfg" ] && [ -f "$cfg" ]; then
  cp "$cfg" "` + captureDir + `/$seq.ini"
else
  touch "` + captureDir + `/$seq.none"
fi
printf '%s\t%s\t%s\t%s\n' "$seq" "$cfg" "600" "$*" >> "` + metaOut + `"
exit 0
`
	if err := os.WriteFile(fakeBin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}

	cfgDir := filepath.Join(tmp, "cfg")
	if err := os.MkdirAll(cfgDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// Default artwork.xml does NOT use texture or marquee.
	defaultArtwork := `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480">
    <layer resource="screenshot"/>
    <layer resource="cover"/>
    <layer resource="wheel"/>
  </output>
</artwork>
`
	if err := os.WriteFile(filepath.Join(cfgDir, "artwork.xml"), []byte(defaultArtwork), 0o644); err != nil {
		t.Fatal(err)
	}

	// Per-platform custom-snes.xml uses texture (still does not use marquee).
	customSnesArtwork := `<?xml version="1.0" encoding="UTF-8"?>
<artwork>
  <output type="screenshot" width="640" height="480">
    <layer resource="screenshot"/>
    <layer resource="cover"/>
    <layer resource="wheel"/>
    <layer resource="texture"/>
  </output>
</artwork>
`
	if err := os.WriteFile(filepath.Join(cfgDir, "custom-snes.xml"), []byte(customSnesArtwork), 0o644); err != nil {
		t.Fatal(err)
	}

	customCfg := filepath.Join(cfgDir, "config.ini")
	iniBody := "[screenscraper]\nuserCreds=\"alice:secret\"\n\n[snes]\nartworkXml=\"custom-snes.xml\"\n"
	if err := os.WriteFile(customCfg, []byte(iniBody), 0o600); err != nil {
		t.Fatal(err)
	}

	sys := newTestSystemService(t, appconfig.Settings{
		BinaryPath:    fakeBin,
		ConfigIniPath: customCfg,
	})
	svc := NewRunnerService(sys)

	// Single-platform Start for snes honors [snes] artworkXml="custom-snes.xml".
	if _, err := svc.Start(runner.JobRequest{
		Mode:     "scrape",
		Platform: "snes",
		Scraper:  "screenscraper",
	}); err != nil {
		t.Fatalf("Start(snes) error = %v", err)
	}
	waitJobDone(t, svc)

	// Multi-platform StartBatch (nes + snes) unions resources across both artwork files.
	if _, err := svc.StartBatch(runner.BatchRequest{
		Items: []runner.BatchItem{
			{Platform: "nes", FolderName: "nes", InputFolder: filepath.Join(tmp, "roms", "nes"), ROMCount: 1},
			{Platform: "snes", FolderName: "snes", InputFolder: filepath.Join(tmp, "roms", "snes"), ROMCount: 1},
		},
		RunScrape: true,
		Scraper:   "screenscraper",
	}); err != nil {
		t.Fatalf("StartBatch(nes+snes) error = %v", err)
	}
	waitBatchDone(t, svc)

	runs := readCapturedRuns(t, metaOut, captureDir)
	if len(runs) != 3 {
		t.Fatalf("expected 3 captured runs (1 single + 2 batch), got %d", len(runs))
	}
	for i, run := range runs {
		doc := configini.Parse(run.cfgBody, run.cfgPath)
		mainIdx := findConfigSectionIndex(doc.Sections, "main")
		if mainIdx < 0 {
			t.Fatalf("run %d missing [main] section: %+v", i, doc.Sections)
		}
		if got := doc.Sections[mainIdx].Values["cacheTextures"]; got != "true" {
			t.Fatalf("run %d [main][cacheTextures] = %q, want \"true\"", i, got)
		}
		if got := doc.Sections[mainIdx].Values["cacheMarquees"]; got != "false" {
			t.Fatalf("run %d [main][cacheMarquees] = %q, want \"false\"", i, got)
		}
	}
}

func TestEffectiveCacheEnabledSectionPrecedence(t *testing.T) {
	sections := []configini.Section{
		{
			Name:   "main",
			Kind:   configini.KindMain,
			Values: map[string]string{"cacheTextures": "false", "cacheWheels": "false"},
		},
		{
			Name:   "snes",
			Kind:   configini.KindPlatform,
			Values: map[string]string{"cacheTextures": "false", "cacheWheels": "true"},
		},
		{
			Name:   "screenscraper",
			Kind:   configini.KindScraper,
			Values: map[string]string{"cacheTextures": "true"},
		},
	}

	// [<scraper>] overrides [<platform>] when both set the same cache* key.
	if got := effectiveCacheEnabled(sections, "cacheTextures", false, "screenscraper", []string{"snes"}); !got {
		t.Fatalf("effectiveCacheEnabled(cacheTextures) = false, want true ([screenscraper] should override [snes])")
	}

	// Flip: [<platform>] enables, [<scraper>] disables -> [<scraper>] wins.
	sections[1].Values["cacheTextures"] = "true"
	sections[2].Values["cacheTextures"] = "false"
	if got := effectiveCacheEnabled(sections, "cacheTextures", true, "screenscraper", []string{"snes"}); got {
		t.Fatalf("effectiveCacheEnabled(cacheTextures) = true, want false ([screenscraper] should override [snes])")
	}

	// [<platform>] overrides [main] when [<scraper>] does not set the key.
	if got := effectiveCacheEnabled(sections, "cacheWheels", false, "screenscraper", []string{"snes"}); !got {
		t.Fatalf("effectiveCacheEnabled(cacheWheels) = false, want true ([snes] should override [main])")
	}
}
