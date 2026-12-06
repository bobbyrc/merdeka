package services

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"

	"github.com/bobbyrc/merdeka/internal/artwork"
	"github.com/bobbyrc/merdeka/internal/configini"
	"github.com/bobbyrc/merdeka/internal/runner"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// RunnerService supervises Skyscraper CLI runs and emits live Wails events.
type RunnerService struct {
	mu              sync.RWMutex
	startMu         sync.Mutex
	app             *application.App
	sys             *SystemService
	manager         *runner.Manager
	batch           *runner.BatchManager
	jobCleanups     map[string]func()
	finishedJobs    map[string]bool
	batchCleanups   map[string]func()
	finishedBatches map[string]bool
}

// NewRunnerService constructs a RunnerService wired to emit runner events.
func NewRunnerService(sys *SystemService) *RunnerService {
	svc := &RunnerService{
		sys:             sys,
		jobCleanups:     make(map[string]func()),
		finishedJobs:    make(map[string]bool),
		batchCleanups:   make(map[string]func()),
		finishedBatches: make(map[string]bool),
	}
	svc.manager = runner.NewManager(runner.Callbacks{
		OnLog: func(line string) {
			if app := svc.getApp(); app != nil {
				app.Event.Emit("runner:log", line)
			}
		},
		OnProgress: func(p runner.Progress) {
			if app := svc.getApp(); app != nil {
				app.Event.Emit("runner:progress", p)
			}
		},
		OnPrompt: func(prompt runner.Prompt) {
			if app := svc.getApp(); app != nil {
				app.Event.Emit("runner:prompt", prompt)
			}
		},
		OnPromptCleared: func() {
			if app := svc.getApp(); app != nil {
				app.Event.Emit("runner:prompt_cleared", "")
			}
		},
		OnFinished: func(status runner.JobStatus) {
			svc.finishJobCleanup(status.JobID)
			if app := svc.getApp(); app != nil {
				app.Event.Emit("runner:finished", status)
			}
		},
	})
	svc.batch = runner.NewBatchManager(svc.manager, func(status runner.BatchStatus) {
		if !status.Running {
			svc.finishBatchCleanup(status.BatchID)
		}
		if app := svc.getApp(); app != nil {
			app.Event.Emit("runner:batch", status)
		}
	})
	return svc
}

// SetApp stores the Wails application instance used to emit events.
func (r *RunnerService) SetApp(app *application.App) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.app = app
}

func (r *RunnerService) getApp() *application.App {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.app
}

// PreviewCommand builds and returns the credential-masked CLI command preview for req.
func (r *RunnerService) PreviewCommand(req runner.JobRequest) (string, error) {
	req = r.withDefaultConfigPath(req)
	_, display, err := runner.BuildArgs(req)
	if err != nil {
		return "", err
	}
	return display, nil
}

// Start launches a Skyscraper job in a PTY using the configured or auto-detected binary.
func (r *RunnerService) Start(req runner.JobRequest) (runner.JobStatus, error) {
	r.startMu.Lock()
	defer r.startMu.Unlock()

	binPath := strings.TrimSpace(r.sys.BinaryPath())
	if binPath == "" {
		return runner.JobStatus{}, errors.New("Skyscraper binary not configured; set it in Settings")
	}
	if r.batch.Status().Running {
		return runner.JobStatus{}, errors.New("a batch is already running")
	}

	req = r.withDefaultConfigPath(req)
	if req.Mode == "scrape" && !r.manager.Status().Running {
		overlayPath, summaryLog, cleanup := r.prepareScrapeConfigOverlay(req.ConfigPath, req.ArtworkPath, req.Scraper, []string{req.Platform})
		if overlayPath != "" {
			req.ConfigPath = overlayPath
		}
		status, err := r.manager.Start(binPath, req)
		if err != nil {
			if cleanup != nil {
				cleanup()
			}
			return status, err
		}
		r.bindJobCleanup(status.JobID, cleanup)
		if summaryLog != "" {
			if app := r.getApp(); app != nil {
				app.Event.Emit("runner:log", summaryLog)
			}
		}
		return status, nil
	}

	status, err := r.manager.Start(binPath, req)
	if err == nil {
		r.bindJobCleanup(status.JobID, nil)
	}
	return status, err
}

// Respond sends a user reply to the active interactive Skyscraper prompt.
func (r *RunnerService) Respond(response string) error {
	return r.manager.Respond(response)
}

// Cancel sends SIGINT to the running Skyscraper job.
func (r *RunnerService) Cancel() error {
	return r.manager.Cancel()
}

// Status returns the current JobStatus snapshot.
func (r *RunnerService) Status() runner.JobStatus {
	return r.manager.Status()
}

// RecentLogs returns buffered log lines from the current or most recent job.
func (r *RunnerService) RecentLogs() []string {
	logs := r.manager.RecentLogs()
	if logs == nil {
		return []string{}
	}
	return logs
}

// StartBatch launches a sequential multi-platform batch run using the configured or auto-detected binary.
func (r *RunnerService) StartBatch(req runner.BatchRequest) (runner.BatchStatus, error) {
	r.startMu.Lock()
	defer r.startMu.Unlock()

	binPath := strings.TrimSpace(r.sys.BinaryPath())
	if binPath == "" {
		return runner.BatchStatus{}, errors.New("Skyscraper binary not configured; set it in Settings")
	}

	if strings.TrimSpace(req.ConfigPath) == "" {
		if settings, err := r.sys.GetSettings(); err == nil && strings.TrimSpace(settings.ConfigIniPath) != "" {
			req.ConfigPath = r.sys.ConfigIniPath()
		}
	}

	if req.RunScrape && !r.batch.Status().Running && !r.manager.Status().Running {
		effectiveScraper := strings.TrimSpace(req.Scraper)
		if effectiveScraper == "" {
			effectiveScraper = "screenscraper"
		}
		platforms := make([]string, 0, len(req.Items))
		for _, item := range req.Items {
			platforms = append(platforms, item.Platform)
		}
		overlayPath, summaryLog, cleanup := r.prepareScrapeConfigOverlay(req.ConfigPath, req.ArtworkPath, effectiveScraper, platforms)
		if overlayPath != "" {
			req.ScrapeConfigPath = overlayPath
		}
		status, err := r.batch.Start(binPath, req)
		if err != nil {
			if cleanup != nil {
				cleanup()
			}
			return status, err
		}
		r.bindBatchCleanup(status.BatchID, cleanup)
		if summaryLog != "" {
			if app := r.getApp(); app != nil {
				app.Event.Emit("runner:log", summaryLog)
			}
		}
		return status, nil
	}

	status, err := r.batch.Start(binPath, req)
	if err == nil {
		r.bindBatchCleanup(status.BatchID, nil)
	}
	return status, err
}

// CancelBatch requests cancellation of the active batch and any running child job.
func (r *RunnerService) CancelBatch() error {
	return r.batch.Cancel()
}

// BatchStatus returns the current BatchStatus snapshot.
func (r *RunnerService) BatchStatus() runner.BatchStatus {
	return r.batch.Status()
}

func (r *RunnerService) withDefaultConfigPath(req runner.JobRequest) runner.JobRequest {
	if strings.TrimSpace(req.ConfigPath) == "" {
		if settings, err := r.sys.GetSettings(); err == nil && strings.TrimSpace(settings.ConfigIniPath) != "" {
			req.ConfigPath = settings.ConfigIniPath
		}
	}
	return req
}

func (r *RunnerService) bindJobCleanup(jobID string, fn func()) {
	r.bindMapCleanup(r.jobCleanups, r.finishedJobs, jobID, fn)
}

func (r *RunnerService) finishJobCleanup(jobID string) {
	r.finishMapCleanup(r.jobCleanups, r.finishedJobs, jobID)
}

func (r *RunnerService) bindBatchCleanup(batchID string, fn func()) {
	r.bindMapCleanup(r.batchCleanups, r.finishedBatches, batchID, fn)
}

func (r *RunnerService) finishBatchCleanup(batchID string) {
	r.finishMapCleanup(r.batchCleanups, r.finishedBatches, batchID)
}

func (r *RunnerService) bindMapCleanup(cleanups map[string]func(), finished map[string]bool, id string, fn func()) {
	if id == "" {
		if fn != nil {
			fn()
		}
		return
	}
	r.mu.Lock()
	if finished[id] {
		delete(finished, id)
		r.mu.Unlock()
		if fn != nil {
			fn()
		}
		return
	}
	if fn != nil {
		cleanups[id] = fn
	}
	r.mu.Unlock()
}

func (r *RunnerService) finishMapCleanup(cleanups map[string]func(), finished map[string]bool, id string) {
	if id == "" {
		return
	}
	r.mu.Lock()
	if fn, ok := cleanups[id]; ok {
		delete(cleanups, id)
		r.mu.Unlock()
		fn()
		return
	}
	finished[id] = true
	r.mu.Unlock()
}

func (r *RunnerService) prepareScrapeConfigOverlay(baseConfigPath, artworkPath, scraper string, platforms []string) (overlayPath string, summaryLog string, cleanup func()) {
	effectiveBaseCfg := strings.TrimSpace(baseConfigPath)
	if effectiveBaseCfg == "" {
		effectiveBaseCfg = r.sys.ConfigIniPath()
	}

	cfgDoc, err := configini.Load(effectiveBaseCfg)
	if err != nil {
		return "", "", nil
	}

	var artPaths []string
	resolvedArtworkPath := strings.TrimSpace(artworkPath)
	if resolvedArtworkPath != "" {
		if _, err := os.Stat(resolvedArtworkPath); err != nil {
			return "", "", nil
		}
		artPaths = []string{resolvedArtworkPath}
	} else {
		configDir := filepath.Dir(effectiveBaseCfg)
		if configDir == "" || configDir == "." {
			configDir = r.sys.Folders().Config
		}
		homeDir, _ := os.UserHomeDir()
		seenPaths := make(map[string]bool)
		addPlatformArtwork := func(plat string) {
			p := configini.EffectivePaths(cfgDoc.Sections, plat, configDir, r.sys.Folders().Cache, homeDir).ArtworkXML
			if p == "" {
				p = filepath.Join(r.sys.Folders().Config, "artwork.xml")
			}
			if !seenPaths[p] {
				seenPaths[p] = true
				artPaths = append(artPaths, p)
			}
		}
		if len(platforms) == 0 {
			addPlatformArtwork("")
		} else {
			for _, p := range platforms {
				addPlatformArtwork(strings.TrimSpace(p))
			}
		}
	}

	var reqRes artwork.ScrapedResources
	for _, artPath := range artPaths {
		artDoc, err := artwork.Load(artPath)
		if err != nil {
			return "", "", nil
		}
		res, ok := artwork.RequiredResources(artDoc)
		if !ok {
			return "", "", nil
		}
		reqRes.Cover = reqRes.Cover || res.Cover
		reqRes.Screenshot = reqRes.Screenshot || res.Screenshot
		reqRes.Wheel = reqRes.Wheel || res.Wheel
		reqRes.Marquee = reqRes.Marquee || res.Marquee
		reqRes.Texture = reqRes.Texture || res.Texture
	}
	if !reqRes.AnyDisabled() {
		return "", "", nil
	}

	sections := copyConfigSections(cfgDoc.Sections)

	mainIdx := -1
	for i := range sections {
		if strings.EqualFold(sections[i].Name, "main") {
			mainIdx = i
			break
		}
	}
	if mainIdx < 0 {
		sections = append(sections, configini.Section{
			Name:   "main",
			Kind:   configini.KindMain,
			Values: make(map[string]string),
		})
		mainIdx = len(sections) - 1
	}

	overrides := reqRes.CacheConfigOverrides()
	overrideKeys := make([]string, 0, len(overrides))
	for k := range overrides {
		overrideKeys = append(overrideKeys, k)
	}
	sort.Strings(overrideKeys)

	disabledCount := 0
	for _, k := range overrideKeys {
		v := overrides[k]
		if hasExplicitOverride(sections, k, scraper, platforms) {
			continue
		}
		sections[mainIdx].Values[k] = v
		if v == "false" {
			disabledCount++
		}
	}
	if disabledCount == 0 {
		return "", "", nil
	}

	rendered := configini.Render(cfgDoc.Raw, sections)

	targetDir := filepath.Dir(effectiveBaseCfg)
	if effectiveBaseCfg == "" || targetDir == "" || targetDir == "." {
		targetDir = r.sys.Folders().Config
	}
	if targetDir == "" {
		return "", "", nil
	}
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		return "", "", nil
	}
	tmp, err := os.CreateTemp(targetDir, ".merdeka-scrape-*.ini")
	if err != nil {
		return "", "", nil
	}
	tmpName := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return "", "", nil
	}
	if _, err := tmp.WriteString(rendered); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return "", "", nil
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return "", "", nil
	}

	summaryLog = formatArtworkOverlaySummary(sections, reqRes, scraper, platforms)
	return tmpName, summaryLog, func() { _ = os.Remove(tmpName) }
}

func copyConfigSections(src []configini.Section) []configini.Section {
	dst := make([]configini.Section, len(src))
	for i, sec := range src {
		vals := make(map[string]string, len(sec.Values))
		for k, v := range sec.Values {
			vals[k] = v
		}
		dst[i] = configini.Section{
			Name:   sec.Name,
			Kind:   sec.Kind,
			Values: vals,
		}
	}
	return dst
}

func hasExplicitOverride(sections []configini.Section, key, scraper string, platforms []string) bool {
	for _, sec := range sections {
		if !matchesOverlaySection(sec.Name, scraper, platforms) {
			continue
		}
		if strings.TrimSpace(sec.Values[key]) != "" {
			return true
		}
	}
	return false
}

func matchesOverlaySection(sectionName, scraper string, platforms []string) bool {
	if strings.EqualFold(sectionName, "main") {
		return true
	}
	if s := strings.TrimSpace(scraper); s != "" && strings.EqualFold(sectionName, s) {
		return true
	}
	for _, p := range platforms {
		if pt := strings.TrimSpace(p); pt != "" && strings.EqualFold(sectionName, pt) {
			return true
		}
	}
	return false
}

func formatArtworkOverlaySummary(sections []configini.Section, reqRes artwork.ScrapedResources, scraper string, platforms []string) string {
	resourceKeys := []struct {
		name     string
		key      string
		required bool
	}{
		{"cover", "cacheCovers", reqRes.Cover},
		{"marquee", "cacheMarquees", reqRes.Marquee},
		{"screenshot", "cacheScreenshots", reqRes.Screenshot},
		{"texture", "cacheTextures", reqRes.Texture},
		{"wheel", "cacheWheels", reqRes.Wheel},
	}

	var needed, skipped []string
	for _, rk := range resourceKeys {
		if effectiveCacheEnabled(sections, rk.key, rk.required, scraper, platforms) {
			needed = append(needed, rk.name)
		} else {
			skipped = append(skipped, rk.name)
		}
	}

	if len(needed) > 0 {
		return fmt.Sprintf("[merdeka] Artwork config: downloading %s (skipping unused: %s)", strings.Join(needed, ", "), strings.Join(skipped, ", "))
	}
	return fmt.Sprintf("[merdeka] Artwork config: skipping unused: %s", strings.Join(skipped, ", "))
}

func effectiveCacheEnabled(sections []configini.Section, key string, fallback bool, scraper string, platforms []string) bool {
	enabled := fallback
	applySection := func(secName string) {
		if strings.TrimSpace(secName) == "" {
			return
		}
		for _, sec := range sections {
			if !strings.EqualFold(sec.Name, secName) {
				continue
			}
			if val := strings.TrimSpace(sec.Values[key]); val != "" {
				if parsed, err := strconv.ParseBool(val); err == nil {
					enabled = parsed
				}
			}
		}
	}

	applySection("main")
	for _, p := range platforms {
		applySection(strings.TrimSpace(p))
	}
	applySection(strings.TrimSpace(scraper))
	return enabled
}
