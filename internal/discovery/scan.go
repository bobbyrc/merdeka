package discovery

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/bobbyrc/merdeka/internal/cache"
	"github.com/bobbyrc/merdeka/internal/skyscraper"
)

// DetectedPlatform describes a discovered ROM subfolder and its resolved Skyscraper/frontend paths.
type DetectedPlatform struct {
	FolderName      string `json:"folderName"`
	FolderPath      string `json:"folderPath"`
	PlatformID      string `json:"platformId"`   // mapped Skyscraper platform ID, or "" if unmapped
	PlatformName    string `json:"platformName"` // friendly display label
	Mapped          bool   `json:"mapped"`
	ROMCount        int    `json:"romCount"`
	CachedCount     int    `json:"cachedCount"`
	InputFolder     string `json:"inputFolder"`
	GameListFolder  string `json:"gameListFolder"`
	MediaFolder     string `json:"mediaFolder"`
	Frontend        string `json:"frontend"`
	PostCopyImgsDir string `json:"postCopyImgsDir,omitempty"` // e.g. <folderPath>/Imgs for OnionOS/GarlicOS
}

// ScanResult summarizes layout detection and discovered platform folders under a selected root.
type ScanResult struct {
	SelectedPath   string             `json:"selectedPath"`
	RomsRoot       string             `json:"romsRoot"`
	DetectedLayout string             `json:"detectedLayout"` // preset ID (never "auto")
	LayoutName     string             `json:"layoutName"`
	LayoutReason   string             `json:"layoutReason"`
	Platforms      []DetectedPlatform `json:"platforms"`
	TotalROMs      int                `json:"totalRoms"`
	MappedCount    int                `json:"mappedCount"`
	UnmappedCount  int                `json:"unmappedCount"`
}

var utilityFolderSkipSet = map[string]bool{
	"bios":                      true,
	"saves":                     true,
	"states":                    true,
	"screenshots":               true,
	"images":                    true,
	"media":                     true,
	"videos":                    true,
	"manuals":                   true,
	"themes":                    true,
	"bezels":                    true,
	"cheats":                    true,
	"overlays":                  true,
	"shaders":                   true,
	"system":                    true,
	"configs":                   true,
	"gamelists":                 true,
	"downloaded_media":          true,
	"thumbnails":                true,
	"playlists":                 true,
	"cache":                     true,
	"logs":                      true,
	"system volume information": true,
	"$recycle.bin":              true,
	"spotlight-v100":            true,
	"trashes":                   true,
}

var romWalkSkipSubdirs = map[string]bool{
	"imgs":    true,
	"media":   true,
	".media":  true,
	"images":  true,
	"videos":  true,
	"manuals": true,
}

var ignoredMetadataFiles = map[string]bool{
	"gamelist.xml":         true,
	"miyoogamelist.xml":    true,
	"metadata.pegasus.txt": true,
}

var broadROMFormats = []string{
	"*.zip", "*.7z", "*.chd", "*.iso", "*.cue", "*.bin", "*.m3u", "*.pbp",
	"*.rvz", "*.cso", "*.nds", "*.gba", "*.gbc", "*.gb", "*.nes", "*.sfc",
	"*.smc", "*.md", "*.gen", "*.n64", "*.z64", "*.v64", "*.pce", "*.sms",
	"*.gg", "*.ml",
}

var unmappedExcludedExts = map[string]bool{
	".txt":   true,
	".xml":   true,
	".png":   true,
	".jpg":   true,
	".jpeg":  true,
	".mp4":   true,
	".pdf":   true,
	".nfo":   true,
	".cfg":   true,
	".ini":   true,
	".json":  true,
	".db":    true,
	".srm":   true,
	".sav":   true,
	".state": true,
	".rtc":   true,
}

var onionShortFolders = map[string]bool{
	"FC": true, "SFC": true, "MD": true, "PS": true,
	"GB": true, "GBC": true, "GBA": true, "PCE": true,
}

var garlicShortFolders = map[string]bool{
	"FC": true, "SFC": true, "MD": true,
}

// ScanRoot inspects selectedPath, locates the ROMs root directory, detects (or
// applies) the frontend/CFW layout, maps platform folders, and counts ROMs and cache hits.
func ScanRoot(selectedPath string, platforms []skyscraper.Platform, baseCacheDir string, layoutOverride string) (ScanResult, error) {
	cleaned := filepath.Clean(strings.TrimSpace(selectedPath))
	if strings.TrimSpace(selectedPath) == "" {
		return ScanResult{}, fmt.Errorf("selected path cannot be empty")
	}

	info, err := os.Stat(cleaned)
	if err != nil {
		return ScanResult{}, err
	}
	if !info.IsDir() {
		return ScanResult{}, fmt.Errorf("selected path is not a directory: %s", cleaned)
	}

	platformByID := make(map[string]skyscraper.Platform, len(platforms))
	for _, p := range platforms {
		platformByID[p.ID] = p
	}

	romsRoot := locateRomsRoot(cleaned, platforms)

	var detectedLayout, layoutName, layoutReason string
	overrideNorm := strings.ToLower(strings.TrimSpace(layoutOverride))
	if overrideNorm != "" && overrideNorm != "auto" {
		preset, ok := findLayoutPreset(overrideNorm)
		if !ok {
			return ScanResult{}, fmt.Errorf("unknown layout preset %q", layoutOverride)
		}
		detectedLayout = preset.ID
		layoutName = preset.Name
		layoutReason = fmt.Sprintf("Manual layout override (%s)", preset.Name)
	} else {
		detectedLayout, layoutReason = detectLayout(cleaned, romsRoot)
		if preset, ok := findLayoutPreset(detectedLayout); ok {
			layoutName = preset.Name
		} else {
			layoutName = detectedLayout
		}
	}

	baseRoots := layoutSignalRoots(cleaned, romsRoot)
	esdeBase := resolveESDEBase(baseRoots, romsRoot)
	retroarchBase := resolveRetroArchBase(baseRoots)

	entries, err := os.ReadDir(romsRoot)
	if err != nil {
		return ScanResult{}, err
	}

	detected := make([]DetectedPlatform, 0, len(entries))
	totalROMs := 0
	mappedCount := 0
	unmappedCount := 0

	for _, entry := range entries {
		dirName := entry.Name()
		if dirName == "" || strings.HasPrefix(dirName, ".") {
			continue
		}
		if utilityFolderSkipSet[strings.ToLower(dirName)] {
			continue
		}

		folderPath := filepath.Join(romsRoot, dirName)
		if !isDirectoryEntry(entry, folderPath) {
			continue
		}

		platformID, mapped := MapFolderToPlatform(dirName, platforms)
		var platform skyscraper.Platform
		var platformName string
		if mapped {
			platform = platformByID[platformID]
			platformName = friendlyPlatformName(platform)
		}

		romCount := countROMFiles(folderPath, mapped, platform.Formats)
		cachedCount := 0
		if mapped && baseCacheDir != "" {
			cachedCount = countCachedPlatformIDs(filepath.Join(baseCacheDir, platformID), romCount)
		}

		frontend, gameListFolder, mediaFolder, postCopyImgsDir := resolvePlatformPaths(
			detectedLayout,
			dirName,
			folderPath,
			platformID,
			esdeBase,
			retroarchBase,
		)

		detected = append(detected, DetectedPlatform{
			FolderName:      dirName,
			FolderPath:      folderPath,
			PlatformID:      platformID,
			PlatformName:    platformName,
			Mapped:          mapped,
			ROMCount:        romCount,
			CachedCount:     cachedCount,
			InputFolder:     folderPath,
			GameListFolder:  gameListFolder,
			MediaFolder:     mediaFolder,
			Frontend:        frontend,
			PostCopyImgsDir: postCopyImgsDir,
		})

		totalROMs += romCount
		if mapped {
			mappedCount++
		} else {
			unmappedCount++
		}
	}

	sortDetectedPlatforms(detected)

	return ScanResult{
		SelectedPath:   cleaned,
		RomsRoot:       romsRoot,
		DetectedLayout: detectedLayout,
		LayoutName:     layoutName,
		LayoutReason:   layoutReason,
		Platforms:      detected,
		TotalROMs:      totalROMs,
		MappedCount:    mappedCount,
		UnmappedCount:  unmappedCount,
	}, nil
}

func locateRomsRoot(selectedPath string, platforms []skyscraper.Platform) string {
	entries, err := os.ReadDir(selectedPath)
	if err != nil {
		return selectedPath
	}

	// Match direct children preserving exact on-disk casing in preferred order.
	for _, preferred := range []string{"Roms", "roms", "ROMs"} {
		for _, entry := range entries {
			if entry.Name() == preferred {
				cand := filepath.Join(selectedPath, entry.Name())
				if isDirectoryEntry(entry, cand) && hasPlatformOrROMSubfolder(cand, platforms) {
					return cand
				}
			}
		}
	}

	// Check RetroPie/roms (and case-insensitive RetroPie dir).
	for _, entry := range entries {
		if strings.EqualFold(entry.Name(), "retropie") {
			retroPieDir := filepath.Join(selectedPath, entry.Name())
			if !isDirectoryEntry(entry, retroPieDir) {
				continue
			}
			subEntries, err := os.ReadDir(retroPieDir)
			if err != nil {
				continue
			}
			for _, sub := range subEntries {
				if strings.EqualFold(sub.Name(), "roms") {
					cand := filepath.Join(retroPieDir, sub.Name())
					if isDirectoryEntry(sub, cand) && hasPlatformOrROMSubfolder(cand, platforms) {
						return cand
					}
				}
			}
		}
	}

	return selectedPath
}

func hasPlatformOrROMSubfolder(romsDir string, platforms []skyscraper.Platform) bool {
	entries, err := os.ReadDir(romsDir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		name := entry.Name()
		if name == "" || strings.HasPrefix(name, ".") {
			continue
		}
		if utilityFolderSkipSet[strings.ToLower(name)] {
			continue
		}
		subPath := filepath.Join(romsDir, name)
		if !isDirectoryEntry(entry, subPath) {
			continue
		}
		if _, ok := MapFolderToPlatform(name, platforms); ok {
			return true
		}
		if countROMFiles(subPath, false, nil) > 0 {
			return true
		}
	}
	return false
}

func layoutSignalRoots(selectedPath, romsRoot string) []string {
	seen := make(map[string]struct{})
	var roots []string
	add := func(p string) {
		p = filepath.Clean(p)
		if p == "" {
			return
		}
		if _, ok := seen[p]; ok {
			return
		}
		seen[p] = struct{}{}
		roots = append(roots, p)
	}

	add(selectedPath)
	if romsRoot == selectedPath {
		base := filepath.Base(selectedPath)
		parent := filepath.Dir(selectedPath)
		if strings.EqualFold(base, "roms") && parent != selectedPath {
			add(parent)
			if strings.EqualFold(filepath.Base(parent), "retropie") {
				add(filepath.Dir(parent))
			}
		}
	} else {
		parent := filepath.Dir(romsRoot)
		if parent != selectedPath {
			add(parent)
		}
	}
	return roots
}

func detectLayout(selectedPath, romsRoot string) (layoutID string, reason string) {
	roots := layoutSignalRoots(selectedPath, romsRoot)

	// 1. Strong OnionOS / Miyoo signals: .tmp_update, Miyoo/, or miyoogamelist.xml
	for _, r := range roots {
		if pathExists(filepath.Join(r, ".tmp_update")) {
			return "onion", "Detected OnionOS (.tmp_update found)"
		}
		if dirExists(filepath.Join(r, "Miyoo")) {
			return "onion", "Detected OnionOS (Miyoo directory found)"
		}
		if pathExists(filepath.Join(r, "miyoogamelist.xml")) {
			return "onion", "Detected OnionOS (miyoogamelist.xml found)"
		}
	}
	if hasSubfolderFile(romsRoot, "miyoogamelist.xml") {
		return "onion", "Detected OnionOS (miyoogamelist.xml in ROM folder)"
	}

	// 2. GarlicOS: CFW/config or CFW/skin + Roms/ with FC/SFC/MD
	for _, r := range roots {
		hasCFW := dirExists(filepath.Join(r, "CFW", "config")) || dirExists(filepath.Join(r, "CFW", "skin"))
		if hasCFW && (strings.EqualFold(filepath.Base(romsRoot), "roms") || hasAnySubdir(romsRoot, garlicShortFolders)) {
			return "garlic", "Detected GarlicOS (CFW configuration and ROM folders)"
		}
	}

	// 3. OnionOS folder heuristic: Imgs/ inside system folders alongside FC/SFC/MD/PS
	if hasAnySubdir(romsRoot, onionShortFolders) && hasSubfolderDir(romsRoot, "Imgs") {
		return "onion", "Detected OnionOS (Miyoo system folders with Imgs/)"
	}

	// 4. muOS: MUOS/ directory
	for _, r := range roots {
		if dirExists(filepath.Join(r, "MUOS")) {
			return "muos", "Detected muOS (MUOS directory found)"
		}
	}

	// 5. ES-DE: ES-DE/ directory or sibling gamelists/ + downloaded_media/
	for _, r := range roots {
		if dirExists(filepath.Join(r, "ES-DE")) {
			return "esde", "Detected ES-DE (ES-DE directory found)"
		}
		if dirExists(filepath.Join(r, "gamelists")) && dirExists(filepath.Join(r, "downloaded_media")) {
			return "esde", "Detected ES-DE (gamelists/ and downloaded_media/ found)"
		}
	}

	// 6. Batocera / Knulli / Rocknix: batocera.conf, system/batocera.conf, or bios/ + saves/ + roms/
	for _, r := range roots {
		if fileExists(filepath.Join(r, "batocera.conf")) || fileExists(filepath.Join(r, "system", "batocera.conf")) {
			return "batocera", "Detected Batocera / Knulli / Rocknix (batocera.conf found)"
		}
		if dirExists(filepath.Join(r, "bios")) && dirExists(filepath.Join(r, "saves")) &&
			(dirExists(filepath.Join(r, "roms")) || strings.EqualFold(filepath.Base(romsRoot), "roms")) {
			return "batocera", "Detected Batocera / Knulli / Rocknix (bios/, saves/, and roms/ found)"
		}
	}

	// 7. RetroArch: playlists/ + thumbnails/ or retroarch.cfg
	for _, r := range roots {
		if dirExists(filepath.Join(r, "playlists")) && dirExists(filepath.Join(r, "thumbnails")) {
			return "retroarch", "Detected RetroArch (playlists/ and thumbnails/ found)"
		}
		if fileExists(filepath.Join(r, "retroarch.cfg")) {
			return "retroarch", "Detected RetroArch (retroarch.cfg found)"
		}
	}

	// 8. Pegasus: any subfolder contains metadata.pegasus.txt
	if hasSubfolderFile(romsRoot, "metadata.pegasus.txt") {
		return "pegasus", "Detected Pegasus Frontend (metadata.pegasus.txt found)"
	}

	// 9. Default fallback
	return "emulationstation", "Standard ROM folder (EmulationStation gamelist.xml + media/)"
}

func resolveESDEBase(roots []string, romsRoot string) string {
	for _, r := range roots {
		esdeDir := filepath.Join(r, "ES-DE")
		if dirExists(esdeDir) {
			return esdeDir
		}
	}
	for _, r := range roots {
		if dirExists(filepath.Join(r, "gamelists")) && dirExists(filepath.Join(r, "downloaded_media")) {
			return r
		}
	}
	if len(roots) > 1 {
		return roots[1]
	}
	parent := filepath.Dir(romsRoot)
	if parent != "" && parent != romsRoot && strings.EqualFold(filepath.Base(romsRoot), "roms") {
		return parent
	}
	return roots[0]
}

func resolveRetroArchBase(roots []string) string {
	for _, r := range roots {
		if dirExists(filepath.Join(r, "playlists")) && dirExists(filepath.Join(r, "thumbnails")) {
			return r
		}
		if fileExists(filepath.Join(r, "retroarch.cfg")) {
			return r
		}
	}
	if len(roots) > 1 {
		return roots[1]
	}
	return roots[0]
}

func resolvePlatformPaths(layout, folderName, folderPath, platformID, esdeBase, retroarchBase string) (frontend, gameListFolder, mediaFolder, postCopyImgsDir string) {
	// ES-DE looks up gamelists and downloaded_media strictly by the ROM
	// system folder name (e.g. "n3ds", "tg-cd", "tg16", "genesis"), NOT
	// Skyscraper's internal platform ID ("3ds", "pcenginecd", "pcengine", "megadrive").
	esdeDir := folderName
	if esdeDir == "" {
		esdeDir = platformID
	}

	switch layout {
	case "batocera":
		return "batocera", folderPath, folderPath, ""
	case "esde":
		return "esde",
			filepath.Join(esdeBase, "gamelists", esdeDir),
			filepath.Join(esdeBase, "downloaded_media", esdeDir),
			""
	case "onion", "garlic":
		return "emulationstation",
			folderPath,
			filepath.Join(folderPath, ".media"),
			filepath.Join(folderPath, "Imgs")
	case "retroarch":
		return "retroarch",
			filepath.Join(retroarchBase, "playlists"),
			filepath.Join(retroarchBase, "thumbnails"),
			""
	case "pegasus":
		return "pegasus",
			folderPath,
			filepath.Join(folderPath, "media"),
			""
	case "attractmode":
		return "attractmode",
			folderPath,
			filepath.Join(folderPath, "media"),
			""
	case "retrobat":
		return "retrobat",
			folderPath,
			filepath.Join(folderPath, "media"),
			""
	default: // "emulationstation", "muos"
		return "emulationstation",
			folderPath,
			filepath.Join(folderPath, "media"),
			""
	}
}

func countROMFiles(folderPath string, mapped bool, platformFormats []string) int {
	var allowedExts map[string]bool
	var globPatterns []string
	if mapped {
		allowedExts, globPatterns = compileAllowedFormats(platformFormats, broadROMFormats)
	}

	count := 0
	_ = filepath.WalkDir(folderPath, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if path == folderPath {
			return nil
		}

		name := d.Name()
		rel, err := filepath.Rel(folderPath, path)
		if err != nil {
			return nil
		}
		depth := strings.Count(rel, string(filepath.Separator)) + 1

		if d.IsDir() {
			if strings.HasPrefix(name, ".") || romWalkSkipSubdirs[strings.ToLower(name)] {
				return filepath.SkipDir
			}
			if depth >= 2 {
				return filepath.SkipDir
			}
			return nil
		}

		if depth > 2 {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			if info, statErr := os.Stat(path); statErr != nil || info.IsDir() {
				return nil
			}
		}

		if strings.HasPrefix(name, ".") || strings.HasPrefix(name, "._") {
			return nil
		}
		lowerName := strings.ToLower(name)
		if ignoredMetadataFiles[lowerName] {
			return nil
		}

		if mapped {
			if matchesCompiledFormats(lowerName, allowedExts, globPatterns) {
				count++
			}
			return nil
		}

		ext := strings.ToLower(filepath.Ext(name))
		if ext == "" || unmappedExcludedExts[ext] {
			return nil
		}
		count++
		return nil
	})

	return count
}

func compileAllowedFormats(platformFormats, extraFormats []string) (map[string]bool, []string) {
	exts := make(map[string]bool, len(platformFormats)+len(extraFormats))
	var globs []string

	addPattern := func(raw string) {
		p := strings.ToLower(strings.TrimSpace(raw))
		if p == "" {
			return
		}
		if strings.HasPrefix(p, "*.") && !strings.ContainsAny(p[2:], "*?[") {
			exts[p[1:]] = true
			return
		}
		globs = append(globs, p)
	}

	for _, f := range platformFormats {
		addPattern(f)
	}
	for _, f := range extraFormats {
		addPattern(f)
	}
	return exts, globs
}

func matchesCompiledFormats(lowerName string, exts map[string]bool, globs []string) bool {
	ext := filepath.Ext(lowerName)
	if ext != "" && exts[ext] {
		return true
	}
	for _, g := range globs {
		if ok, err := filepath.Match(g, lowerName); err == nil && ok {
			return true
		}
	}
	return false
}

func countCachedPlatformIDs(platformCacheDir string, romCount int) int {
	resources, err := cache.ReadDB(platformCacheDir)
	if err != nil || len(resources) == 0 {
		return 0
	}

	distinct := make(map[string]struct{})
	for _, r := range resources {
		if r.ID != "" {
			distinct[r.ID] = struct{}{}
		}
	}

	n := len(distinct)
	if romCount > 0 && n > romCount {
		return romCount
	}
	return n
}

func sortDetectedPlatforms(platforms []DetectedPlatform) {
	sort.Slice(platforms, func(i, j int) bool {
		a, b := platforms[i], platforms[j]
		ra, rb := platformSortRank(a), platformSortRank(b)
		if ra != rb {
			return ra < rb
		}
		la := strings.ToLower(a.FolderName)
		lb := strings.ToLower(b.FolderName)
		if la != lb {
			return la < lb
		}
		return a.FolderName < b.FolderName
	})
}

func platformSortRank(p DetectedPlatform) int {
	switch {
	case p.Mapped && p.ROMCount > 0:
		return 0
	case !p.Mapped && p.ROMCount > 0:
		return 1
	case p.Mapped:
		return 2
	default:
		return 3
	}
}

func isDirectoryEntry(entry fs.DirEntry, fullPath string) bool {
	if entry.IsDir() {
		return true
	}
	if entry.Type()&os.ModeSymlink != 0 {
		info, err := os.Stat(fullPath)
		return err == nil && info.IsDir()
	}
	return false
}

func pathExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func hasAnySubdir(root string, names map[string]bool) bool {
	entries, err := os.ReadDir(root)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if names[e.Name()] && isDirectoryEntry(e, filepath.Join(root, e.Name())) {
			return true
		}
	}
	return false
}

func hasSubfolderDir(root string, target string) bool {
	entries, err := os.ReadDir(root)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".") {
			continue
		}
		sub := filepath.Join(root, e.Name())
		if !isDirectoryEntry(e, sub) {
			continue
		}
		if dirExists(filepath.Join(sub, target)) {
			return true
		}
	}
	return false
}

func hasSubfolderFile(root string, filename string) bool {
	entries, err := os.ReadDir(root)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".") {
			continue
		}
		sub := filepath.Join(root, e.Name())
		if !isDirectoryEntry(e, sub) {
			continue
		}
		if fileExists(filepath.Join(sub, filename)) {
			return true
		}
	}
	return false
}
