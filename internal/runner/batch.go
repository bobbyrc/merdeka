package runner

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// BatchItem describes one platform entry in a multi-platform batch run.
type BatchItem struct {
	Platform        string `json:"platform"`
	FolderName      string `json:"folderName"`
	InputFolder     string `json:"inputFolder"`
	GameListFolder  string `json:"gameListFolder,omitempty"`
	MediaFolder     string `json:"mediaFolder,omitempty"`
	Frontend        string `json:"frontend,omitempty"`
	PostCopyImgsDir string `json:"postCopyImgsDir,omitempty"`
	ROMCount        int    `json:"romCount"`
}

// BatchRequest describes options and platforms for a sequential batch run.
type BatchRequest struct {
	Items       []BatchItem `json:"items"`
	Scraper     string      `json:"scraper"` // default "screenscraper"
	UserCreds   string      `json:"userCreds,omitempty"`
	RunScrape   bool        `json:"runScrape"`
	RunGenerate bool        `json:"runGenerate"`
	OnlyMissing bool        `json:"onlyMissing"`
	Refresh     bool        `json:"refresh"`
	Videos      bool        `json:"videos"`
	Manuals     bool        `json:"manuals"`
	Interactive bool        `json:"interactive"`
	Threads     int         `json:"threads,omitempty"`
	ArtworkPath      string `json:"artworkPath,omitempty"`
	ConfigPath       string `json:"configPath,omitempty"`
	ScrapeConfigPath string `json:"-"`
}

// BatchItemStatus represents the execution state of a single platform in a batch.
type BatchItemStatus struct {
	Platform   string `json:"platform"`
	FolderName string `json:"folderName"`
	ROMCount   int    `json:"romCount"`
	State      string `json:"state"` // "queued" | "scraping" | "generating" | "syncing" | "done" | "error" | "cancelled"
	Found      int    `json:"found"`
	Skipped    int    `json:"skipped"`
	Error      string `json:"error,omitempty"`
}

// BatchStatus is a point-in-time snapshot of a multi-platform batch run.
type BatchStatus struct {
	Running      bool              `json:"running"`
	BatchID      string            `json:"batchId"`
	CurrentIndex int               `json:"currentIndex"`
	TotalItems   int               `json:"totalItems"`
	CurrentStage string            `json:"currentStage"` // "idle" | "scraping" | "generating" | "syncing" | "done" | "cancelled"
	Items        []BatchItemStatus `json:"items"`
	Error        string            `json:"error,omitempty"`
}

// BatchManager orchestrates multi-platform scrape/generate/sync runs
// on top of a scrape Manager and a pipelined post-processing Manager.
type BatchManager struct {
	mu       sync.Mutex
	cbMu     sync.Mutex
	mgr      *Manager
	postMgr  *Manager
	onUpdate func(BatchStatus)

	batchSeq        int
	cancelled       bool
	scrapingDone    bool
	activePostIndex int
	activePostStage string
	status          BatchStatus
}

type postTask struct {
	index int
	item  BatchItem
}

// NewBatchManager creates a BatchManager backed by mgr and an optional update callback.
func NewBatchManager(mgr *Manager, onUpdate func(BatchStatus)) *BatchManager {
	var postMgr *Manager
	if mgr != nil {
		postMgr = NewManager(Callbacks{OnLog: mgr.logCallback()})
	}
	return &BatchManager{
		mgr:             mgr,
		postMgr:         postMgr,
		onUpdate:        onUpdate,
		activePostIndex: -1,
		status: BatchStatus{
			CurrentStage: "idle",
		},
	}
}

// Start validates req and begins sequential batch execution in a background goroutine.
func (b *BatchManager) Start(binaryPath string, req BatchRequest) (BatchStatus, error) {
	if b.mgr == nil {
		return BatchStatus{}, errors.New("runner manager is required")
	}
	if strings.TrimSpace(binaryPath) == "" {
		return BatchStatus{}, errors.New("binaryPath is required")
	}
	if len(req.Items) == 0 {
		return BatchStatus{}, errors.New("at least one batch item is required")
	}
	if !req.RunScrape && !req.RunGenerate {
		return BatchStatus{}, errors.New("at least one of runScrape or runGenerate must be enabled")
	}
	if req.RunScrape && strings.TrimSpace(req.Scraper) == "" {
		req.Scraper = "screenscraper"
	}

	b.mu.Lock()
	if b.status.Running || b.mgr.Status().Running || (b.postMgr != nil && b.postMgr.Status().Running) {
		b.mu.Unlock()
		return BatchStatus{}, errors.New("a job or batch is already running")
	}

	b.batchSeq++
	batchID := fmt.Sprintf("batch-%d", b.batchSeq)
	items := make([]BatchItem, len(req.Items))
	copy(items, req.Items)

	itemStatuses := make([]BatchItemStatus, len(items))
	for i, item := range items {
		itemStatuses[i] = BatchItemStatus{
			Platform:   item.Platform,
			FolderName: item.FolderName,
			ROMCount:   item.ROMCount,
			State:      "queued",
		}
	}

	b.cancelled = false
	b.scrapingDone = false
	b.activePostIndex = -1
	b.activePostStage = ""
	b.status = BatchStatus{
		Running:      true,
		BatchID:      batchID,
		CurrentIndex: 0,
		TotalItems:   len(items),
		CurrentStage: "idle",
		Items:        itemStatuses,
	}

	snapshot := cloneBatchStatus(b.status)
	b.mu.Unlock()

	go b.runLoop(binaryPath, req, items)

	return snapshot, nil
}

// Cancel requests cancellation of the active batch and any currently running child jobs.
func (b *BatchManager) Cancel() error {
	b.mu.Lock()
	if !b.status.Running {
		b.mu.Unlock()
		return nil
	}
	b.cancelled = true
	mgr := b.mgr
	postMgr := b.postMgr
	b.mu.Unlock()

	var err1, err2 error
	if mgr != nil {
		err1 = mgr.Cancel()
	}
	if postMgr != nil {
		err2 = postMgr.Cancel()
	}
	return errors.Join(err1, err2)
}

// Status returns a snapshot copy of the current BatchStatus.
func (b *BatchManager) Status() BatchStatus {
	b.mu.Lock()
	defer b.mu.Unlock()
	return cloneBatchStatus(b.status)
}

func (b *BatchManager) runLoop(binaryPath string, req BatchRequest, items []BatchItem) {
	if !req.RunScrape || !req.RunGenerate || len(items) <= 1 || b.postMgr == nil {
		b.runSequential(binaryPath, req, items)
		return
	}
	b.runPipelined(binaryPath, req, items)
}

func (b *BatchManager) runSequential(binaryPath string, req BatchRequest, items []BatchItem) {
	cancelled := false
	cancelFrom := len(items)

	for i, item := range items {
		if b.isCancelled() {
			cancelled = true
			cancelFrom = i
			break
		}

		if req.RunScrape {
			b.setStage(i, "scraping", "scraping")
			jobStatus, wasCancelled, err := b.runJobOn(b.mgr, binaryPath, buildScrapeJobRequest(item, req))
			if wasCancelled {
				b.recordStats(i, jobStatus, true)
				cancelled = true
				cancelFrom = i
				break
			}
			b.recordStats(i, jobStatus, true)
			if err != nil {
				b.markItemError(i, err.Error())
				continue
			}
		}

		if b.isCancelled() {
			cancelled = true
			cancelFrom = i
			break
		}

		if req.RunGenerate {
			b.setStage(i, "generating", "generating")
			jobStatus, wasCancelled, err := b.runJobOn(b.mgr, binaryPath, buildGenerateJobRequest(item, req))
			if wasCancelled {
				cancelled = true
				cancelFrom = i
				break
			}
			if !req.RunScrape {
				b.recordStats(i, jobStatus, false)
			}
			if err != nil {
				b.markItemError(i, err.Error())
				continue
			}
		}

		if b.isCancelled() {
			cancelled = true
			cancelFrom = i
			break
		}

		if item.PostCopyImgsDir != "" {
			b.setStage(i, "syncing", "syncing")
			if err := syncPostCopyImgs(item.MediaFolder, item.PostCopyImgsDir); err != nil {
				b.markItemError(i, err.Error())
				continue
			}
		}

		if b.isCancelled() {
			cancelled = true
			cancelFrom = i
			break
		}

		b.markItemDone(i)
	}

	b.updateAndEmit(func() {
		b.status.Running = false
		if cancelled || b.cancelled {
			b.status.CurrentStage = "cancelled"
			for idx := cancelFrom; idx < len(b.status.Items); idx++ {
				b.status.Items[idx].State = "cancelled"
			}
		} else {
			b.status.CurrentStage = "done"
		}
	})
}

func (b *BatchManager) runPipelined(binaryPath string, req BatchRequest, items []BatchItem) {
	postCh := make(chan postTask, len(items))
	postDone := make(chan struct{})

	go func() {
		defer func() {
			b.mu.Lock()
			b.activePostIndex = -1
			b.activePostStage = ""
			b.mu.Unlock()
			close(postDone)
		}()

		for task := range postCh {
			if b.isCancelled() {
				break
			}

			b.setPostStage(task.index, "generating")
			_, wasCancelled, err := b.runJobOn(b.postMgr, binaryPath, buildGenerateJobRequest(task.item, req))
			if wasCancelled {
				break
			}
			if err != nil {
				b.markPostItemError(task.index, err.Error())
				continue
			}

			if task.item.PostCopyImgsDir != "" {
				if b.isCancelled() {
					break
				}
				b.setPostStage(task.index, "syncing")
				if err := syncPostCopyImgs(task.item.MediaFolder, task.item.PostCopyImgsDir); err != nil {
					b.markPostItemError(task.index, err.Error())
					continue
				}
			}

			if b.isCancelled() {
				break
			}
			b.markPostItemDone(task.index)
		}
	}()

	for i, item := range items {
		if b.isCancelled() {
			break
		}

		b.setStage(i, "scraping", "scraping")
		jobStatus, wasCancelled, err := b.runJobOn(b.mgr, binaryPath, buildScrapeJobRequest(item, req))
		b.recordStats(i, jobStatus, true)
		if wasCancelled {
			break
		}
		if err != nil {
			b.markItemError(i, err.Error())
			continue
		}

		postCh <- postTask{index: i, item: item}
	}
	close(postCh)

	b.updateAndMaybeEmit(func() bool {
		b.scrapingDone = true
		if !b.cancelled && b.activePostIndex >= 0 && b.activePostStage != "" {
			b.status.CurrentIndex = b.activePostIndex
			b.status.CurrentStage = b.activePostStage
			return true
		}
		return false
	})

	<-postDone

	b.updateAndEmit(func() {
		b.status.Running = false
		if b.cancelled {
			b.status.CurrentStage = "cancelled"
			for idx := range b.status.Items {
				if b.status.Items[idx].State != "done" && b.status.Items[idx].State != "error" {
					b.status.Items[idx].State = "cancelled"
				}
			}
		} else {
			b.status.CurrentStage = "done"
		}
	})
}

func (b *BatchManager) runJobOn(mgr *Manager, binaryPath string, jobReq JobRequest) (JobStatus, bool, error) {
	b.mu.Lock()
	if b.cancelled {
		b.mu.Unlock()
		return JobStatus{}, true, nil
	}
	_, startErr := mgr.Start(binaryPath, jobReq)
	b.mu.Unlock()

	if startErr != nil {
		return JobStatus{}, b.isCancelled(), startErr
	}

	<-mgr.waitDone()
	jobStatus := mgr.Status()
	if b.isCancelled() {
		return jobStatus, true, nil
	}
	if err := jobResultError(jobStatus); err != nil {
		return jobStatus, false, err
	}
	return jobStatus, false, nil
}

func jobResultError(st JobStatus) error {
	if st.Error != "" {
		return errors.New(st.Error)
	}
	if st.ExitCode != nil && *st.ExitCode != 0 {
		return fmt.Errorf("%s exited with code %d", st.Mode, *st.ExitCode)
	}
	return nil
}

func (b *BatchManager) isCancelled() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.cancelled
}

func (b *BatchManager) setStage(index int, stage, itemState string) {
	b.updateAndEmit(func() {
		b.status.CurrentIndex = index
		b.status.CurrentStage = stage
		b.status.Items[index].State = itemState
	})
}

func (b *BatchManager) setPostStage(index int, stage string) {
	b.updateAndEmit(func() {
		b.status.Items[index].State = stage
		b.activePostIndex = index
		b.activePostStage = stage
		if b.scrapingDone {
			b.status.CurrentIndex = index
			b.status.CurrentStage = stage
		}
	})
}

func (b *BatchManager) recordStats(index int, jobStatus JobStatus, isScrape bool) {
	found := jobStatus.Progress.Found
	if found == 0 && jobStatus.Summary != nil {
		found = jobStatus.Summary.Processed
	}
	skipped := 0
	if jobStatus.Summary != nil {
		skipped = jobStatus.Summary.Skipped
	}

	b.mu.Lock()
	if isScrape || found > 0 {
		b.status.Items[index].Found = found
	}
	if isScrape || skipped > 0 {
		b.status.Items[index].Skipped = skipped
	}
	b.mu.Unlock()
}

func (b *BatchManager) markItemError(index int, errMsg string) {
	b.updateAndEmit(func() {
		b.status.Items[index].State = "error"
		b.status.Items[index].Error = errMsg
	})
}

func (b *BatchManager) markItemDone(index int) {
	b.updateAndEmit(func() {
		b.status.Items[index].State = "done"
	})
}

func (b *BatchManager) markPostItemError(index int, errMsg string) {
	b.updateAndEmit(func() {
		b.activePostIndex = -1
		b.activePostStage = ""
		b.status.Items[index].State = "error"
		b.status.Items[index].Error = errMsg
	})
}

func (b *BatchManager) markPostItemDone(index int) {
	b.updateAndEmit(func() {
		b.activePostIndex = -1
		b.activePostStage = ""
		b.status.Items[index].State = "done"
	})
}

func (b *BatchManager) updateAndEmit(fn func()) {
	b.updateAndMaybeEmit(func() bool {
		fn()
		return true
	})
}

func (b *BatchManager) updateAndMaybeEmit(fn func() bool) {
	b.cbMu.Lock()
	defer b.cbMu.Unlock()

	b.mu.Lock()
	shouldEmit := fn()
	var snapshot BatchStatus
	if shouldEmit {
		snapshot = cloneBatchStatus(b.status)
	}
	b.mu.Unlock()

	if shouldEmit && b.onUpdate != nil {
		b.onUpdate(snapshot)
	}
}

func buildScrapeJobRequest(item BatchItem, req BatchRequest) JobRequest {
	flags := []string{"unattend", "nohints"}
	if req.OnlyMissing {
		flags = append(flags, "onlymissing")
	}
	if req.Videos {
		flags = append(flags, "videos")
	}
	if req.Manuals {
		flags = append(flags, "manuals")
	}
	if req.Interactive && scraperSupportsInteractive(req.Scraper) {
		flags = append(flags, "interactive")
	}

	configPath := req.ConfigPath
	if strings.TrimSpace(req.ScrapeConfigPath) != "" {
		configPath = req.ScrapeConfigPath
	}

	return JobRequest{
		Mode:           "scrape",
		Platform:       item.Platform,
		Scraper:        req.Scraper,
		InputFolder:    item.InputFolder,
		ConfigPath:     configPath,
		UserCreds:      req.UserCreds,
		Threads:        req.Threads,
		Refresh:        req.Refresh,
		ExcludePattern: "._*",
		Flags:          flags,
	}
}

func buildGenerateJobRequest(item BatchItem, req BatchRequest) JobRequest {
	// Always pass "relative" so generated gamelists use portable "./..." ROM
	// paths instead of the host machine's mount path (e.g. /Volumes/SDCard/...).
	flags := []string{"unattend", "nohints", "relative"}
	if req.Videos {
		flags = append(flags, "videos")
	}
	if req.Manuals {
		flags = append(flags, "manuals")
	}

	return JobRequest{
		Mode:           "generate",
		Platform:       item.Platform,
		Frontend:       item.Frontend,
		InputFolder:    item.InputFolder,
		GameListFolder: item.GameListFolder,
		MediaFolder:    item.MediaFolder,
		ArtworkPath:    req.ArtworkPath,
		ConfigPath:     req.ConfigPath,
		ExcludePattern: "._*",
		Flags:          flags,
	}
}

func scraperSupportsInteractive(scraper string) bool {
	switch strings.ToLower(strings.TrimSpace(scraper)) {
	case "screenscraper", "arcadedb", "import", "esgamelist":
		return false
	default:
		return true
	}
}

func syncPostCopyImgs(mediaFolder, destDir string) error {
	if strings.TrimSpace(mediaFolder) == "" || strings.TrimSpace(destDir) == "" {
		return nil
	}
	if err := os.MkdirAll(destDir, 0o755); err != nil {
		return fmt.Errorf("create post-copy Imgs dir: %w", err)
	}

	copiedStems := make(map[string]struct{})
	sourceDirs := []string{
		filepath.Join(mediaFolder, "screenshots"),
		filepath.Join(mediaFolder, "covers"),
	}

	for _, srcDir := range sourceDirs {
		entries, err := os.ReadDir(srcDir)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return fmt.Errorf("read media dir %s: %w", srcDir, err)
		}

		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			name := entry.Name()
			if strings.HasPrefix(name, "._") {
				continue
			}
			ext := strings.ToLower(filepath.Ext(name))
			if ext != ".png" && ext != ".jpg" {
				continue
			}
			stem := strings.TrimSuffix(name, filepath.Ext(name))
			if _, exists := copiedStems[stem]; exists {
				continue
			}

			srcPath := filepath.Join(srcDir, name)
			dstPath := filepath.Join(destDir, name)
			if err := copyFile(srcPath, dstPath); err != nil {
				return fmt.Errorf("copy %s to %s: %w", srcPath, dstPath, err)
			}
			copiedStems[stem] = struct{}{}
		}
	}

	return nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.Create(dst)
	if err != nil {
		return err
	}

	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

func cloneBatchStatus(s BatchStatus) BatchStatus {
	out := s
	if s.Items != nil {
		out.Items = make([]BatchItemStatus, len(s.Items))
		copy(out.Items, s.Items)
	}
	return out
}
