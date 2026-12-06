package runner

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func writeFakeBatchScript(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "fake-skyscraper.sh")
	script := "#!/bin/sh\nset -eu\n" + body + "\n"
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake script: %v", err)
	}
	return path
}

func waitForBatchDone(t *testing.T, bm *BatchManager, doneCh <-chan BatchStatus) BatchStatus {
	t.Helper()
	select {
	case st := <-doneCh:
		return st
	case <-time.After(10 * time.Second):
		t.Fatalf("timed out waiting for batch completion; status=%+v", bm.Status())
		return BatchStatus{}
	}
}

func TestBatchValidationAndFlags(t *testing.T) {
	mgr := NewManager(Callbacks{})
	bm := NewBatchManager(mgr, nil)

	if _, err := bm.Start("/bin/echo", BatchRequest{RunScrape: true}); err == nil {
		t.Fatal("expected error for empty items")
	}
	if _, err := bm.Start("/bin/echo", BatchRequest{
		Items: []BatchItem{{Platform: "snes", InputFolder: "/roms/snes"}},
	}); err == nil {
		t.Fatal("expected error when both RunScrape and RunGenerate are false")
	}

	// Overlapping single job prevents BatchManager.Start.
	gateFile := filepath.Join(t.TempDir(), "gate")
	blocker := writeFakeBatchScript(t, fmt.Sprintf(`
while [ ! -f %q ]; do
  sleep 0.05
done
`, gateFile))

	if _, err := mgr.Start(blocker, JobRequest{
		Mode:     "scrape",
		Platform: "snes",
		Scraper:  "screenscraper",
	}); err != nil {
		t.Fatalf("mgr.Start failed: %v", err)
	}
	if _, err := bm.Start(blocker, BatchRequest{
		Items:     []BatchItem{{Platform: "snes", InputFolder: "/roms/snes"}},
		RunScrape: true,
	}); err == nil {
		t.Fatal("expected batch Start to fail while single job is running")
	}
	if err := os.WriteFile(gateFile, []byte("go"), 0o644); err != nil {
		t.Fatalf("write gate: %v", err)
	}
	<-mgr.waitDone()

	// Verify interactive flag gating across scrapers.
	for _, disallowed := range []string{"screenscraper", "arcadedb", "import", "esgamelist"} {
		req := buildScrapeJobRequest(BatchItem{Platform: "snes", InputFolder: "/roms/snes"}, BatchRequest{
			Scraper:     disallowed,
			RunScrape:   true,
			Interactive: true,
		})
		for _, f := range req.Flags {
			if f == "interactive" {
				t.Fatalf("scraper %q must not receive interactive flag: %v", disallowed, req.Flags)
			}
		}
	}
	allowedReq := buildScrapeJobRequest(BatchItem{Platform: "snes", InputFolder: "/roms/snes"}, BatchRequest{
		Scraper:     "thegamesdb",
		RunScrape:   true,
		Interactive: true,
		OnlyMissing: true,
		Videos:      true,
		Manuals:     true,
	})
	wantFlags := []string{"unattend", "nohints", "onlymissing", "videos", "manuals", "interactive"}
	if !reflect.DeepEqual(allowedReq.Flags, wantFlags) {
		t.Fatalf("allowed flags = %v, want %v", allowedReq.Flags, wantFlags)
	}
}

func TestBatchSequentialGatherAndGenerate(t *testing.T) {
	tmp := t.TempDir()
	argsLog := filepath.Join(tmp, "invocations.log")
	script := writeFakeBatchScript(t, fmt.Sprintf(`
printf '%%s\n' "$*" >> %q
echo "#1/2, (2/0)"
echo "Total number of games: 2"
echo "Successfully processed games: 2"
echo "Skipped games: 1"
`, argsLog))

	var mu sync.Mutex
	var updates []BatchStatus
	doneCh := make(chan BatchStatus, 1)

	mgr := NewManager(Callbacks{})
	bm := NewBatchManager(mgr, func(st BatchStatus) {
		mu.Lock()
		updates = append(updates, st)
		mu.Unlock()
		if !st.Running && (st.CurrentStage == "done" || st.CurrentStage == "cancelled") {
			select {
			case doneCh <- st:
			default:
			}
		}
	})

	req := BatchRequest{
		Items: []BatchItem{
			{
				Platform:       "snes",
				FolderName:     "SFC",
				InputFolder:    filepath.Join(tmp, "Roms/SFC"),
				GameListFolder: filepath.Join(tmp, "Roms/SFC"),
				MediaFolder:    filepath.Join(tmp, "media/snes"),
				Frontend:       "emulationstation",
				ROMCount:       2,
			},
			{
				Platform:       "gba",
				FolderName:     "GBA",
				InputFolder:    filepath.Join(tmp, "Roms/GBA"),
				GameListFolder: filepath.Join(tmp, "Roms/GBA"),
				MediaFolder:    filepath.Join(tmp, "media/gba"),
				Frontend:       "emulationstation",
				ROMCount:       3,
			},
		},
		// Leave Scraper empty to verify default "screenscraper".
		RunScrape:   true,
		RunGenerate: true,
		OnlyMissing: true,
		Refresh:     true,
		Videos:      true,
		Manuals:     true,
		Interactive: true, // Should be omitted for screenscraper.
		Threads:     4,
		ArtworkPath: filepath.Join(tmp, "artwork.xml"),
		ConfigPath:  filepath.Join(tmp, "config.ini"),
	}

	initial, err := bm.Start(script, req)
	if err != nil {
		t.Fatalf("bm.Start failed: %v", err)
	}
	if !initial.Running || initial.TotalItems != 2 {
		t.Fatalf("unexpected initial status: %+v", initial)
	}
	if _, err := bm.Start(script, req); err == nil {
		t.Fatal("expected second Start while batch running to fail")
	}

	final := waitForBatchDone(t, bm, doneCh)
	if final.Running || final.CurrentStage != "done" {
		t.Fatalf("unexpected final status: %+v", final)
	}
	for i, item := range final.Items {
		if item.State != "done" {
			t.Fatalf("item %d state = %q, want done", i, item.State)
		}
		if item.Found != 2 || item.Skipped != 1 {
			t.Fatalf("item %d stats = found:%d skipped:%d, want found:2 skipped:1", i, item.Found, item.Skipped)
		}
	}

	// Verify observed per-item state transitions (scraping -> generating -> done)
	// under pipelined execution.
	mu.Lock()
	gotUpdates := append([]BatchStatus(nil), updates...)
	mu.Unlock()

	if len(gotUpdates) == 0 {
		t.Fatal("expected at least one batch status update")
	}
	wantByItem := [][]string{
		{"scraping", "generating", "done"},
		{"queued", "scraping", "generating", "done"},
	}
	for idx, wantStates := range wantByItem {
		var itemStates []string
		for _, u := range gotUpdates {
			st := u.Items[idx].State
			if len(itemStates) == 0 || itemStates[len(itemStates)-1] != st {
				itemStates = append(itemStates, st)
			}
		}
		if !reflect.DeepEqual(itemStates, wantStates) {
			t.Fatalf("item %d states = %v, want %v", idx, itemStates, wantStates)
		}
	}
	lastUpdate := gotUpdates[len(gotUpdates)-1]
	if lastUpdate.Running || lastUpdate.CurrentStage != "done" {
		t.Fatalf("last update = %+v, want Running=false CurrentStage=done", lastUpdate)
	}

	// Verify exact CLI arguments recorded by fake script (snes generate and gba
	// scrape may finish in either order under pipelining).
	rawLog, err := os.ReadFile(argsLog)
	if err != nil {
		t.Fatalf("read invocations log: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(string(rawLog)), "\n")
	if len(lines) != 4 {
		t.Fatalf("got %d invocations, want 4:\n%s", len(lines), string(rawLog))
	}

	findLine := func(match func(string) bool) (int, string) {
		for idx, l := range lines {
			if match(l) {
				return idx, l
			}
		}
		return -1, ""
	}

	snesScrapeIdx, snesScrape := findLine(func(l string) bool {
		return strings.Contains(l, "-p snes -s screenscraper")
	})
	if snesScrapeIdx < 0 {
		t.Fatalf("missing snes scrape invocation in:\n%s", string(rawLog))
	}
	if !strings.Contains(snesScrape, "--excludepattern ._*") {
		t.Fatalf("snes scrape missing --excludepattern ._*: %s", snesScrape)
	}
	if !strings.Contains(snesScrape, "--flags unattend,nohints,onlymissing,videos,manuals") || strings.Contains(snesScrape, "interactive") {
		t.Fatalf("snes scrape flags unexpected: %s", snesScrape)
	}

	snesGenIdx, snesGen := findLine(func(l string) bool {
		return strings.Contains(l, "-p snes ") && !strings.Contains(l, " -s ")
	})
	if snesGenIdx < 0 {
		t.Fatalf("missing snes generate invocation in:\n%s", string(rawLog))
	}
	if !strings.Contains(snesGen, "--excludepattern ._*") {
		t.Fatalf("snes generate missing --excludepattern ._*: %s", snesGen)
	}
	if !strings.Contains(snesGen, "--flags unattend,nohints,relative,videos,manuals") {
		t.Fatalf("snes generate flags unexpected: %s", snesGen)
	}
	if snesScrapeIdx >= snesGenIdx {
		t.Fatalf("expected snes scrape (%d) before snes generate (%d)", snesScrapeIdx, snesGenIdx)
	}

	gbaScrapeIdx, gbaScrape := findLine(func(l string) bool {
		return strings.Contains(l, "-p gba -s screenscraper")
	})
	if gbaScrapeIdx < 0 {
		t.Fatalf("missing gba scrape invocation in:\n%s", string(rawLog))
	}

	gbaGenIdx, _ := findLine(func(l string) bool {
		return strings.Contains(l, "-p gba ") && !strings.Contains(l, " -s ")
	})
	if gbaGenIdx < 0 {
		t.Fatalf("missing gba generate invocation in:\n%s", string(rawLog))
	}
	if gbaScrapeIdx >= gbaGenIdx {
		t.Fatalf("expected gba scrape (%d) before gba generate (%d)", gbaScrapeIdx, gbaGenIdx)
	}
	if snesScrapeIdx >= gbaScrapeIdx {
		t.Fatalf("expected snes scrape (%d) before gba scrape (%d)", snesScrapeIdx, gbaScrapeIdx)
	}
	_ = gbaScrape
}

func TestBatchPostCopyImgsSync(t *testing.T) {
	tmp := t.TempDir()
	mediaDir := filepath.Join(tmp, "media", "snes")
	screenshotsDir := filepath.Join(mediaDir, "screenshots")
	coversDir := filepath.Join(mediaDir, "covers")
	imgsDir := filepath.Join(tmp, "Roms", "SFC", "Imgs")

	if err := os.MkdirAll(screenshotsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(coversDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// Pre-populate covers to verify screenshots take precedence and fallback works.
	if err := os.WriteFile(filepath.Join(coversDir, "Chrono Trigger.png"), []byte("cover-chrono"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(coversDir, "EarthBound.jpg"), []byte("cover-earthbound"), 0o644); err != nil {
		t.Fatal(err)
	}
	// AppleDouble junk file must be skipped.
	if err := os.WriteFile(filepath.Join(coversDir, "._EarthBound.png"), []byte("junk"), 0o644); err != nil {
		t.Fatal(err)
	}

	script := writeFakeBatchScript(t, fmt.Sprintf(`
printf 'miximage-chrono' > %q
printf 'junk' > %q
`, filepath.Join(screenshotsDir, "Chrono Trigger.png"), filepath.Join(screenshotsDir, "._Chrono Trigger.png")))

	doneCh := make(chan BatchStatus, 1)
	var sawSyncStage bool
	var mu sync.Mutex

	mgr := NewManager(Callbacks{})
	bm := NewBatchManager(mgr, func(st BatchStatus) {
		mu.Lock()
		if st.CurrentStage == "syncing" && len(st.Items) > 0 && st.Items[0].State == "syncing" {
			sawSyncStage = true
		}
		mu.Unlock()
		if !st.Running && st.CurrentStage == "done" {
			select {
			case doneCh <- st:
			default:
			}
		}
	})

	if _, err := bm.Start(script, BatchRequest{
		Items: []BatchItem{
			{
				Platform:        "snes",
				FolderName:      "SFC",
				InputFolder:     filepath.Join(tmp, "Roms", "SFC"),
				MediaFolder:     mediaDir,
				Frontend:        "emulationstation",
				PostCopyImgsDir: imgsDir,
			},
		},
		RunGenerate: true,
	}); err != nil {
		t.Fatalf("bm.Start failed: %v", err)
	}

	final := waitForBatchDone(t, bm, doneCh)
	if final.Items[0].State != "done" {
		t.Fatalf("item state = %q error=%q, want done", final.Items[0].State, final.Items[0].Error)
	}

	mu.Lock()
	synced := sawSyncStage
	mu.Unlock()
	if !synced {
		t.Fatal("expected syncing stage update")
	}

	gotChrono, err := os.ReadFile(filepath.Join(imgsDir, "Chrono Trigger.png"))
	if err != nil {
		t.Fatalf("read copied Chrono Trigger.png: %v", err)
	}
	if string(gotChrono) != "miximage-chrono" {
		t.Fatalf("Chrono Trigger.png content = %q, want miximage-chrono (screenshots should take precedence over covers)", string(gotChrono))
	}

	gotEarth, err := os.ReadFile(filepath.Join(imgsDir, "EarthBound.jpg"))
	if err != nil {
		t.Fatalf("read fallback EarthBound.jpg: %v", err)
	}
	if string(gotEarth) != "cover-earthbound" {
		t.Fatalf("EarthBound.jpg content = %q, want cover-earthbound", string(gotEarth))
	}

	if _, err := os.Stat(filepath.Join(imgsDir, "._Chrono Trigger.png")); !os.IsNotExist(err) {
		t.Fatalf("expected AppleDouble file to be ignored, stat err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(imgsDir, "._EarthBound.png")); !os.IsNotExist(err) {
		t.Fatalf("expected AppleDouble file to be ignored, stat err=%v", err)
	}
}

func TestBatchContinuesAfterPlatformFailure(t *testing.T) {
	script := writeFakeBatchScript(t, `
case " $* " in
  *" -p snes "*)
    echo "simulated scrape failure" >&2
    exit 2
    ;;
  *)
    echo "#1/1, (1/0)"
    exit 0
    ;;
esac
`)

	doneCh := make(chan BatchStatus, 1)
	mgr := NewManager(Callbacks{})
	bm := NewBatchManager(mgr, func(st BatchStatus) {
		if !st.Running && st.CurrentStage == "done" {
			select {
			case doneCh <- st:
			default:
			}
		}
	})

	if _, err := bm.Start(script, BatchRequest{
		Items: []BatchItem{
			{Platform: "snes", FolderName: "SFC", InputFolder: "/roms/SFC"},
			{Platform: "gba", FolderName: "GBA", InputFolder: "/roms/GBA"},
		},
		RunScrape:   true,
		RunGenerate: true,
	}); err != nil {
		t.Fatalf("bm.Start failed: %v", err)
	}

	final := waitForBatchDone(t, bm, doneCh)
	if final.CurrentStage != "done" || final.Running {
		t.Fatalf("unexpected final status: %+v", final)
	}
	if final.Items[0].State != "error" || final.Items[0].Error == "" {
		t.Fatalf("expected item 0 error, got %+v", final.Items[0])
	}
	if final.Items[1].State != "done" || final.Items[1].Found != 1 {
		t.Fatalf("expected item 1 done with found=1, got %+v", final.Items[1])
	}
}

func TestBatchCancelMidRun(t *testing.T) {
	startedFile := filepath.Join(t.TempDir(), "started")
	script := writeFakeBatchScript(t, fmt.Sprintf(`
printf 'started' > %q
sleep 30
`, startedFile))

	doneCh := make(chan BatchStatus, 1)
	mgr := NewManager(Callbacks{})
	bm := NewBatchManager(mgr, func(st BatchStatus) {
		if !st.Running && st.CurrentStage == "cancelled" {
			select {
			case doneCh <- st:
			default:
			}
		}
	})

	if _, err := bm.Start(script, BatchRequest{
		Items: []BatchItem{
			{Platform: "snes", FolderName: "SFC", InputFolder: "/roms/SFC"},
			{Platform: "gba", FolderName: "GBA", InputFolder: "/roms/GBA"},
		},
		RunScrape:   true,
		RunGenerate: true,
	}); err != nil {
		t.Fatalf("bm.Start failed: %v", err)
	}

	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(startedFile); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for first batch item process to start")
		}
		time.Sleep(20 * time.Millisecond)
	}

	if err := bm.Cancel(); err != nil {
		t.Fatalf("bm.Cancel failed: %v", err)
	}

	final := waitForBatchDone(t, bm, doneCh)
	if final.Running || final.CurrentStage != "cancelled" {
		t.Fatalf("unexpected final status: %+v", final)
	}
	for i, item := range final.Items {
		if item.State != "cancelled" {
			t.Fatalf("item %d state = %q, want cancelled", i, item.State)
		}
	}

	// Cancel when idle is a no-op.
	if err := bm.Cancel(); err != nil {
		t.Fatalf("idle Cancel returned error: %v", err)
	}
}

func TestBatchPipelinedOverlap(t *testing.T) {
	tmp := t.TempDir()
	gen0Started := filepath.Join(tmp, "gen0.started")
	scrape1Started := filepath.Join(tmp, "scrape1.started")
	genActiveLock := filepath.Join(tmp, "gen.active")

	// snes generate creates gen0Started and waits for scrape1Started.
	// gba scrape creates scrape1Started and waits for gen0Started.
	// If item 1 scrape did not overlap item 0 generate, this deadlocks and times out.
	// Also asserts at most one generate runs at a time via genActiveLock.
	script := writeFakeBatchScript(t, fmt.Sprintf(`
case " $* " in
  *" -p snes -s "*)
    echo "scrape-snes"
    ;;
  *" -p snes "*)
    if [ -f %q ]; then
      echo "concurrent generate detected" >&2
      exit 9
    fi
    touch %q
    printf 'gen0' > %q
    while [ ! -f %q ]; do
      sleep 0.02
    done
    rm -f %q
    echo "generate-snes"
    ;;
  *" -p gba -s "*)
    printf 'scrape1' > %q
    while [ ! -f %q ]; do
      sleep 0.02
    done
    echo "scrape-gba"
    ;;
  *" -p gba "*)
    if [ -f %q ]; then
      echo "concurrent generate detected" >&2
      exit 9
    fi
    touch %q
    rm -f %q
    echo "generate-gba"
    ;;
esac
`, genActiveLock, genActiveLock, gen0Started, scrape1Started, genActiveLock,
		scrape1Started, gen0Started,
		genActiveLock, genActiveLock, genActiveLock))

	var logMu sync.Mutex
	var logs []string
	doneCh := make(chan BatchStatus, 1)

	mgr := NewManager(Callbacks{
		OnLog: func(line string) {
			logMu.Lock()
			logs = append(logs, line)
			logMu.Unlock()
		},
	})
	bm := NewBatchManager(mgr, func(st BatchStatus) {
		if !st.Running && (st.CurrentStage == "done" || st.CurrentStage == "cancelled") {
			select {
			case doneCh <- st:
			default:
			}
		}
	})

	if _, err := bm.Start(script, BatchRequest{
		Items: []BatchItem{
			{Platform: "snes", FolderName: "SFC", InputFolder: "/roms/SFC"},
			{Platform: "gba", FolderName: "GBA", InputFolder: "/roms/GBA"},
		},
		RunScrape:   true,
		RunGenerate: true,
	}); err != nil {
		t.Fatalf("bm.Start failed: %v", err)
	}

	final := waitForBatchDone(t, bm, doneCh)
	if final.Running || final.CurrentStage != "done" {
		t.Fatalf("unexpected final status: %+v", final)
	}
	for i, item := range final.Items {
		if item.State != "done" {
			t.Fatalf("item %d state = %q error=%q, want done", i, item.State, item.Error)
		}
	}

	logMu.Lock()
	joined := strings.Join(logs, "\n")
	logMu.Unlock()
	for _, want := range []string{"scrape-snes", "generate-snes", "scrape-gba", "generate-gba"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("expected OnLog to receive %q; got logs:\n%s", want, joined)
		}
	}
}

func TestBatchScrapeConfigPath(t *testing.T) {
	tmp := t.TempDir()
	genCfg := filepath.Join(tmp, "gen-config.ini")
	scrapeCfg := filepath.Join(tmp, "scrape-config.ini")

	// Unit checks for buildScrapeJobRequest / buildGenerateJobRequest.
	item := BatchItem{Platform: "snes", InputFolder: "/roms/SFC"}
	req := BatchRequest{
		Scraper:          "screenscraper",
		ConfigPath:       genCfg,
		ScrapeConfigPath: scrapeCfg,
	}
	if got := buildScrapeJobRequest(item, req).ConfigPath; got != scrapeCfg {
		t.Fatalf("scrape ConfigPath = %q, want %q", got, scrapeCfg)
	}
	if got := buildGenerateJobRequest(item, req).ConfigPath; got != genCfg {
		t.Fatalf("generate ConfigPath = %q, want %q", got, genCfg)
	}
	fallbackReq := BatchRequest{
		Scraper:          "screenscraper",
		ConfigPath:       genCfg,
		ScrapeConfigPath: "   ",
	}
	if got := buildScrapeJobRequest(item, fallbackReq).ConfigPath; got != genCfg {
		t.Fatalf("scrape fallback ConfigPath = %q, want %q", got, genCfg)
	}

	// End-to-end check verifying CLI flags passed to Skyscraper.
	argsLog := filepath.Join(tmp, "args.log")
	script := writeFakeBatchScript(t, fmt.Sprintf(`printf '%%s\n' "$*" >> %q`, argsLog))
	doneCh := make(chan BatchStatus, 1)

	mgr := NewManager(Callbacks{})
	bm := NewBatchManager(mgr, func(st BatchStatus) {
		if !st.Running && st.CurrentStage == "done" {
			select {
			case doneCh <- st:
			default:
			}
		}
	})

	if _, err := bm.Start(script, BatchRequest{
		Items: []BatchItem{
			{Platform: "snes", FolderName: "SFC", InputFolder: "/roms/SFC"},
			{Platform: "gba", FolderName: "GBA", InputFolder: "/roms/GBA"},
		},
		RunScrape:        true,
		RunGenerate:      true,
		ConfigPath:       genCfg,
		ScrapeConfigPath: scrapeCfg,
	}); err != nil {
		t.Fatalf("bm.Start failed: %v", err)
	}

	final := waitForBatchDone(t, bm, doneCh)
	if final.CurrentStage != "done" {
		t.Fatalf("unexpected final status: %+v", final)
	}

	raw, err := os.ReadFile(argsLog)
	if err != nil {
		t.Fatalf("read args log: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(lines) != 4 {
		t.Fatalf("got %d invocations, want 4:\n%s", len(lines), string(raw))
	}
	for _, line := range lines {
		if strings.Contains(line, " -s ") {
			if !strings.Contains(line, "-c "+scrapeCfg) || strings.Contains(line, genCfg) {
				t.Fatalf("scrape invocation used wrong config: %s", line)
			}
		} else {
			if !strings.Contains(line, "-c "+genCfg) || strings.Contains(line, scrapeCfg) {
				t.Fatalf("generate invocation used wrong config: %s", line)
			}
		}
	}
}

func TestBatchPipelinedCancelPreservesDone(t *testing.T) {
	tmp := t.TempDir()
	gen1Started := filepath.Join(tmp, "gen1.started")
	scrape2Started := filepath.Join(tmp, "scrape2.started")

	// Item 0 (nes): scrape + generate exit 0 quickly -> reaches "done".
	// Item 1 (snes): scrape exits 0; generate writes gen1Started and sleeps.
	// Item 2 (gba): scrape writes scrape2Started and sleeps.
	// Item 3 (psx): stays queued until cancelled.
	script := writeFakeBatchScript(t, fmt.Sprintf(`
case " $* " in
  *" -p nes "*)
    exit 0
    ;;
  *" -p snes -s "*)
    exit 0
    ;;
  *" -p snes "*)
    printf 'gen1' > %q
    sleep 30
    ;;
  *" -p gba -s "*)
    printf 'scrape2' > %q
    sleep 30
    ;;
  *)
    sleep 30
    ;;
esac
`, gen1Started, scrape2Started))

	doneCh := make(chan BatchStatus, 1)
	mgr := NewManager(Callbacks{})
	bm := NewBatchManager(mgr, func(st BatchStatus) {
		if !st.Running && (st.CurrentStage == "cancelled" || st.CurrentStage == "done") {
			select {
			case doneCh <- st:
			default:
			}
		}
	})

	if _, err := bm.Start(script, BatchRequest{
		Items: []BatchItem{
			{Platform: "nes", FolderName: "FC", InputFolder: "/roms/FC"},
			{Platform: "snes", FolderName: "SFC", InputFolder: "/roms/SFC"},
			{Platform: "gba", FolderName: "GBA", InputFolder: "/roms/GBA"},
			{Platform: "psx", FolderName: "PS", InputFolder: "/roms/PS"},
		},
		RunScrape:   true,
		RunGenerate: true,
	}); err != nil {
		t.Fatalf("bm.Start failed: %v", err)
	}

	deadline := time.Now().Add(5 * time.Second)
	for {
		_, errGen := os.Stat(gen1Started)
		_, errScrape := os.Stat(scrape2Started)
		if errGen == nil && errScrape == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for concurrent generate(1) and scrape(2); status=%+v", bm.Status())
		}
		time.Sleep(20 * time.Millisecond)
	}

	if err := bm.Cancel(); err != nil {
		t.Fatalf("bm.Cancel failed: %v", err)
	}

	final := waitForBatchDone(t, bm, doneCh)
	if final.Running || final.CurrentStage != "cancelled" {
		t.Fatalf("unexpected final status: %+v", final)
	}
	if final.Items[0].State != "done" {
		t.Fatalf("item 0 state = %q, want done", final.Items[0].State)
	}
	for idx := 1; idx < 4; idx++ {
		if final.Items[idx].State != "cancelled" {
			t.Fatalf("item %d state = %q, want cancelled", idx, final.Items[idx].State)
		}
	}
	if mgr.Status().Running {
		t.Fatal("expected scrape Manager to be stopped after Cancel")
	}
	if bm.postMgr.Status().Running {
		t.Fatal("expected postMgr to be stopped after Cancel")
	}
}
