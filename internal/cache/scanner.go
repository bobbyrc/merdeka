package cache

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// GameMetadata holds the resolved textual metadata fields for a ROM entry.
type GameMetadata struct {
	Title       string `json:"title"`
	Platform    string `json:"platform"`
	ReleaseDate string `json:"releaseDate"`
	Developer   string `json:"developer"`
	Publisher   string `json:"publisher"`
	Players     string `json:"players"`
	Ages        string `json:"ages"`
	Tags        string `json:"tags"`
	Rating      string `json:"rating"`
	Description string `json:"description"`
}

// MediaAsset describes a resolved binary media resource for a ROM entry.
type MediaAsset struct {
	Type      string `json:"type"`
	Source    string `json:"source"`
	RelPath   string `json:"relPath"`
	Exists    bool   `json:"exists"`
	SizeBytes int64  `json:"sizeBytes"`
}

// ROMEntry represents a single scanned ROM file and its cached metadata and media.
type ROMEntry struct {
	FileName  string                `json:"fileName"`
	FilePath  string                `json:"filePath"`
	SizeBytes int64                 `json:"sizeBytes"`
	CacheID   string                `json:"cacheId"`
	Status    string                `json:"status"` // "complete" | "partial" | "missing"
	Metadata  GameMetadata          `json:"metadata"`
	Media     map[string]MediaAsset `json:"media"`
	Resources []Resource            `json:"resources"`
}

// CacheStats summarizes scan counts and cache resource totals for a platform.
type CacheStats struct {
	Platform       string         `json:"platform"`
	CacheDir       string         `json:"cacheDir"`
	InputDir       string         `json:"inputDir"`
	TotalROMs      int            `json:"totalRoms"`
	CompleteCount  int            `json:"completeCount"`
	PartialCount   int            `json:"partialCount"`
	MissingCount   int            `json:"missingCount"`
	TotalResources int            `json:"totalResources"`
	BySource       map[string]int `json:"bySource"`
	ByType         map[string]int `json:"byType"`
}

// PlatformLibrary is the full scanned view of a platform's ROMs and cache state.
type PlatformLibrary struct {
	Stats      CacheStats      `json:"stats"`
	Entries    []ROMEntry      `json:"entries"`
	Priorities []PriorityOrder `json:"priorities"`
}

var defaultExtraFormats = []string{"*.zip", "*.7z", "*.ml", "*.m3u"}

var ignoredFiles = map[string]bool{
	"gamelist.xml":         true,
	"metadata.pegasus.txt": true,
}

var visualAssetTypes = []string{"cover", "screenshot", "wheel", "marquee", "texture"}

type scannedROMFile struct {
	fileName  string
	filePath  string
	sizeBytes int64
	modTimeMs int64
}

// ScanPlatform scans inputDir for ROMs matching formats (merged with default archive/playlist
// formats), resolves cache IDs using quickid.xml or ComputeCacheID, applies priority rules
// from priorities.xml (always prioritizing "user"), and returns the PlatformLibrary.
func ScanPlatform(platform, inputDir, cacheDir string, formats []string, subdirs bool) (PlatformLibrary, error) {
	var (
		dbResources []Resource
		priorities  []PriorityOrder
		quickIDs    []QuickID
		err         error
	)

	if cacheDir != "" {
		dbResources, err = ReadDB(cacheDir)
		if err != nil {
			return PlatformLibrary{}, err
		}
		priorities, err = ReadPriorities(cacheDir)
		if err != nil {
			return PlatformLibrary{}, err
		}
		quickIDs, err = ReadQuickIDs(cacheDir)
		if err != nil {
			return PlatformLibrary{}, err
		}
	}

	if priorities == nil {
		priorities = []PriorityOrder{}
	}

	stats := CacheStats{
		Platform:       platform,
		CacheDir:       cacheDir,
		InputDir:       inputDir,
		TotalResources: len(dbResources),
		BySource:       make(map[string]int),
		ByType:         make(map[string]int),
	}
	for _, r := range dbResources {
		stats.BySource[r.Source]++
		stats.ByType[r.Type]++
	}

	lib := PlatformLibrary{
		Stats:      stats,
		Entries:    []ROMEntry{},
		Priorities: priorities,
	}

	if inputDir == "" {
		return lib, nil
	}

	dirInfo, err := os.Stat(inputDir)
	if err != nil {
		if os.IsNotExist(err) {
			return lib, nil
		}
		return PlatformLibrary{}, err
	}
	if !dirInfo.IsDir() {
		return PlatformLibrary{}, fmt.Errorf("inputDir %q is not a directory", inputDir)
	}

	patterns := mergeFormats(formats)
	romFiles, err := collectROMFiles(inputDir, patterns, subdirs)
	if err != nil {
		return PlatformLibrary{}, err
	}

	quickMap := make(map[string]QuickID, len(quickIDs))
	for _, q := range quickIDs {
		if q.FilePath == "" {
			continue
		}
		quickMap[filepath.Clean(q.FilePath)] = q
	}

	resourcesByID := make(map[string][]Resource)
	for _, r := range dbResources {
		resourcesByID[r.ID] = append(resourcesByID[r.ID], r)
	}

	prioritySourcesByType := make(map[string][]string, len(priorities))
	for _, p := range priorities {
		prioritySourcesByType[p.Type] = p.Sources
	}

	entries := make([]ROMEntry, 0, len(romFiles))
	for _, rf := range romFiles {
		cacheID := ""
		if q, ok := quickMap[rf.filePath]; ok && q.ID != "" && rf.modTimeMs <= q.Timestamp {
			cacheID = q.ID
		} else {
			cacheID, err = ComputeCacheID(rf.filePath)
			if err != nil {
				return PlatformLibrary{}, err
			}
		}

		romResources := resourcesByID[cacheID]
		resourcesCopy := make([]Resource, len(romResources))
		copy(resourcesCopy, romResources)

		meta, media := resolveEntryResources(cacheDir, romResources, prioritySourcesByType)
		status := classifyROMStatus(len(romResources), meta, media)
		switch status {
		case "complete":
			lib.Stats.CompleteCount++
		case "partial":
			lib.Stats.PartialCount++
		case "missing":
			lib.Stats.MissingCount++
		}
		lib.Stats.TotalROMs++

		entries = append(entries, ROMEntry{
			FileName:  rf.fileName,
			FilePath:  rf.filePath,
			SizeBytes: rf.sizeBytes,
			CacheID:   cacheID,
			Status:    status,
			Metadata:  meta,
			Media:     media,
			Resources: resourcesCopy,
		})
	}

	sort.Slice(entries, func(i, j int) bool {
		li := strings.ToLower(entries[i].FileName)
		lj := strings.ToLower(entries[j].FileName)
		if li != lj {
			return li < lj
		}
		if entries[i].FileName != entries[j].FileName {
			return entries[i].FileName < entries[j].FileName
		}
		return entries[i].FilePath < entries[j].FilePath
	})

	lib.Entries = entries
	return lib, nil
}

func mergeFormats(formats []string) []string {
	seen := make(map[string]bool, len(defaultExtraFormats)+len(formats))
	merged := make([]string, 0, len(defaultExtraFormats)+len(formats))

	addPattern := func(raw string) {
		p := strings.ToLower(strings.TrimSpace(raw))
		if p == "" || seen[p] {
			return
		}
		seen[p] = true
		merged = append(merged, p)
	}

	for _, f := range formats {
		addPattern(f)
	}
	for _, f := range defaultExtraFormats {
		addPattern(f)
	}
	return merged
}

func matchesAnyFormat(fileName string, lowerPatterns []string) bool {
	lowerName := strings.ToLower(fileName)
	for _, pattern := range lowerPatterns {
		matched, err := filepath.Match(pattern, lowerName)
		if err == nil && matched {
			return true
		}
	}
	return false
}

func collectROMFiles(inputDir string, lowerPatterns []string, subdirs bool) ([]scannedROMFile, error) {
	var files []scannedROMFile

	maybeAddFile := func(path string) error {
		name := filepath.Base(path)
		if strings.HasPrefix(name, ".") || ignoredFiles[name] {
			return nil
		}
		if !matchesAnyFormat(name, lowerPatterns) {
			return nil
		}
		info, err := os.Stat(path)
		if err != nil {
			return err
		}
		if info.IsDir() {
			return nil
		}
		absPath, err := filepath.Abs(path)
		if err != nil {
			absPath = filepath.Clean(path)
		}
		files = append(files, scannedROMFile{
			fileName:  name,
			filePath:  absPath,
			sizeBytes: info.Size(),
			modTimeMs: info.ModTime().UnixMilli(),
		})
		return nil
	}

	if !subdirs {
		dirEntries, err := os.ReadDir(inputDir)
		if err != nil {
			return nil, err
		}
		for _, d := range dirEntries {
			name := d.Name()
			if strings.HasPrefix(name, ".") || d.IsDir() {
				continue
			}
			if err := maybeAddFile(filepath.Join(inputDir, name)); err != nil {
				return nil, err
			}
		}
		return files, nil
	}

	err := filepath.WalkDir(inputDir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if path == inputDir {
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if strings.HasPrefix(name, ".") || name == "media" {
				return filepath.SkipDir
			}
			return nil
		}
		return maybeAddFile(path)
	})
	if err != nil {
		return nil, err
	}
	return files, nil
}

func resolveEntryResources(cacheDir string, resources []Resource, prioritySourcesByType map[string][]string) (GameMetadata, map[string]MediaAsset) {
	var meta GameMetadata
	media := make(map[string]MediaAsset)
	if len(resources) == 0 {
		return meta, media
	}

	byType := make(map[string][]Resource)
	for _, r := range resources {
		byType[r.Type] = append(byType[r.Type], r)
	}

	for resType, candidates := range byType {
		winner, ok := pickWinningResource(candidates, prioritySourcesByType[resType])
		if !ok {
			continue
		}

		if binaryTypes[resType] {
			var exists bool
			var sizeBytes int64
			if cacheDir != "" {
				if fullPath, valid := resolveCacheFile(cacheDir, winner.Value); valid {
					if info, err := os.Stat(fullPath); err == nil && !info.IsDir() {
						exists = true
						sizeBytes = info.Size()
					}
				}
			}
			media[resType] = MediaAsset{
				Type:      resType,
				Source:    winner.Source,
				RelPath:   winner.Value,
				Exists:    exists,
				SizeBytes: sizeBytes,
			}
			continue
		}

		switch resType {
		case "title":
			meta.Title = winner.Value
		case "platform":
			meta.Platform = winner.Value
		case "releasedate":
			meta.ReleaseDate = winner.Value
		case "developer":
			meta.Developer = winner.Value
		case "publisher":
			meta.Publisher = winner.Value
		case "players":
			meta.Players = winner.Value
		case "ages":
			meta.Ages = winner.Value
		case "tags":
			meta.Tags = winner.Value
		case "rating":
			meta.Rating = winner.Value
		case "description":
			meta.Description = winner.Value
		}
	}

	return meta, media
}

func pickWinningResource(candidates []Resource, configuredSources []string) (Resource, bool) {
	if len(candidates) == 0 {
		return Resource{}, false
	}

	// Always prepend "user" as highest priority source, matching Cache::readPriorities().
	order := make([]string, 0, 1+len(configuredSources))
	order = append(order, "user")
	for _, src := range configuredSources {
		if src == "user" {
			continue
		}
		order = append(order, src)
	}

	for _, src := range order {
		var best Resource
		found := false
		for _, c := range candidates {
			if c.Source != src {
				continue
			}
			if !found || c.Timestamp >= best.Timestamp {
				best = c
				found = true
			}
		}
		if found {
			return best, true
		}
	}

	best := candidates[0]
	for _, c := range candidates[1:] {
		if c.Timestamp >= best.Timestamp {
			best = c
		}
	}
	return best, true
}

func classifyROMStatus(resourceCount int, meta GameMetadata, media map[string]MediaAsset) string {
	if resourceCount == 0 {
		return "missing"
	}
	if meta.Title != "" {
		for _, typ := range visualAssetTypes {
			if asset, ok := media[typ]; ok && asset.Exists {
				return "complete"
			}
		}
	}
	return "partial"
}
