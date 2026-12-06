package services

import (
	"errors"
	"strconv"
	"strings"
	"sync"

	"github.com/bobbyrc/merdeka/internal/cache"
	"github.com/bobbyrc/merdeka/internal/configini"
	"github.com/bobbyrc/merdeka/internal/runner"
)

// CacheService manages platform ROM/cache scanning, metadata edits,
// resource deletions, source priorities, and Skyscraper cache commands.
type CacheService struct {
	mu  sync.Mutex
	sys *SystemService
	run *RunnerService
}

// NewCacheService creates a CacheService backed by sys and run.
func NewCacheService(sys *SystemService, run *RunnerService) *CacheService {
	return &CacheService{
		sys: sys,
		run: run,
	}
}

// ScanPlatform scans a platform's ROMs and local Skyscraper resource cache.
func (c *CacheService) ScanPlatform(platform string, inputDirOverride string, cacheDirOverride string) (cache.PlatformLibrary, error) {
	if strings.TrimSpace(platform) == "" {
		return cache.PlatformLibrary{}, errors.New("platform is required")
	}

	eff, err := c.sys.EffectivePathsForPlatform(platform)
	if err != nil {
		return cache.PlatformLibrary{}, err
	}

	inputDir := eff.InputFolder
	if strings.TrimSpace(inputDirOverride) != "" {
		inputDir = inputDirOverride
	}

	cacheDir := eff.CacheFolder
	if strings.TrimSpace(cacheDirOverride) != "" {
		cacheDir = cacheDirOverride
	}

	platforms, err := c.sys.ListPlatforms()
	if err != nil {
		return cache.PlatformLibrary{}, err
	}

	var formats []string
	for _, p := range platforms {
		if p.ID == platform {
			formats = p.Formats
			break
		}
	}

	subdirs, err := c.resolveSubdirs(platform)
	if err != nil {
		return cache.PlatformLibrary{}, err
	}

	return cache.ScanPlatform(platform, inputDir, cacheDir, formats, subdirs)
}

// SetUserMetadata updates user-sourced metadata entries in db.xml for a ROM's cache ID.
func (c *CacheService) SetUserMetadata(platform string, cacheDirOverride string, cacheID string, updates map[string]string) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	cacheDir, err := c.resolveCacheDir(platform, cacheDirOverride)
	if err != nil {
		return err
	}
	return cache.SetUserMetadata(cacheDir, cacheID, updates)
}

// DeleteResource removes a cached resource from db.xml and deletes its binary file if applicable.
func (c *CacheService) DeleteResource(platform string, cacheDirOverride string, cacheID string, resType string, source string) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	cacheDir, err := c.resolveCacheDir(platform, cacheDirOverride)
	if err != nil {
		return err
	}
	return cache.DeleteResource(cacheDir, cacheID, resType, source)
}

// SavePriorities writes source priority orders to priorities.xml for the platform cache.
func (c *CacheService) SavePriorities(platform string, cacheDirOverride string, orders []cache.PriorityOrder) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	cacheDir, err := c.resolveCacheDir(platform, cacheDirOverride)
	if err != nil {
		return err
	}
	return cache.WritePriorities(cacheDir, orders)
}

// RunCacheCommand executes a Skyscraper --cache command via RunnerService.
func (c *CacheService) RunCacheCommand(platform string, cacheCommand string, unattend bool) (runner.JobStatus, error) {
	var flags []string
	if unattend {
		flags = append(flags, "unattend")
	}
	req := runner.JobRequest{
		Mode:         "cache",
		Platform:     platform,
		CacheCommand: cacheCommand,
		Flags:        flags,
	}
	return c.run.Start(req)
}

func (c *CacheService) resolveCacheDir(platform string, cacheDirOverride string) (string, error) {
	if strings.TrimSpace(cacheDirOverride) != "" {
		return cacheDirOverride, nil
	}
	if strings.TrimSpace(platform) == "" {
		return "", errors.New("platform is required when cacheDirOverride is empty")
	}
	eff, err := c.sys.EffectivePathsForPlatform(platform)
	if err != nil {
		return "", err
	}
	return eff.CacheFolder, nil
}

func (c *CacheService) resolveSubdirs(platform string) (bool, error) {
	doc, err := configini.Load(c.sys.ConfigIniPath())
	if err != nil {
		return true, err
	}

	subdirs := true
	if mainVal, ok := findSectionKey(doc.Sections, "main", "subdirs"); ok {
		if parsed, err := strconv.ParseBool(strings.TrimSpace(mainVal)); err == nil {
			subdirs = parsed
		}
	}
	if platVal, ok := findSectionKey(doc.Sections, platform, "subdirs"); ok {
		if parsed, err := strconv.ParseBool(strings.TrimSpace(platVal)); err == nil {
			subdirs = parsed
		}
	}
	return subdirs, nil
}

func findSectionKey(sections []configini.Section, sectionName string, key string) (string, bool) {
	for _, sec := range sections {
		if sec.Name == sectionName {
			val, ok := sec.Values[key]
			return val, ok
		}
	}
	for _, sec := range sections {
		if strings.EqualFold(sec.Name, sectionName) {
			val, ok := sec.Values[key]
			return val, ok
		}
	}
	return "", false
}
