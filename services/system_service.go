package services

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/bobbyrc/merdeka/internal/appconfig"
	"github.com/bobbyrc/merdeka/internal/configini"
	"github.com/bobbyrc/merdeka/internal/skyscraper"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// SystemService manages desktop settings, Skyscraper binary probing,
// platform/scraper/frontend catalogs, native file pickers, and path resolution.
type SystemService struct {
	mu           sync.RWMutex
	app          *application.App
	settingsPath string
	settings     appconfig.Settings
	folders      skyscraper.Folders
	binaryInfo   skyscraper.BinaryInfo
}

// NewSystemService creates a SystemService, loading persisted settings and
// resolving Skyscraper working folders.
func NewSystemService() *SystemService {
	settingsPath, _ := appconfig.DefaultPath()
	var settings appconfig.Settings
	if settingsPath != "" {
		if loaded, err := appconfig.Load(settingsPath); err == nil {
			settings = loaded
		}
	}

	info := skyscraper.ProbeBinary(context.Background(), settings.BinaryPath)

	return &SystemService{
		settingsPath: settingsPath,
		settings:     settings,
		folders:      info.Folders,
		binaryInfo:   info,
	}
}

// SetApp stores the Wails application instance used for native dialogs and file manager calls.
func (s *SystemService) SetApp(app *application.App) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.app = app
}

func (s *SystemService) getApp() *application.App {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.app
}

// Folders returns the resolved Skyscraper working directories.
func (s *SystemService) Folders() skyscraper.Folders {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.folders
}

// ConfigIniPath returns the effective path to Skyscraper's config.ini.
func (s *SystemService) ConfigIniPath() string {
	s.mu.RLock()
	custom := strings.TrimSpace(s.settings.ConfigIniPath)
	cfgDir := s.folders.Config
	s.mu.RUnlock()

	if custom != "" {
		return custom
	}
	return filepath.Join(cfgDir, "config.ini")
}

// BinaryPath returns the configured Skyscraper binary path, or the auto-detected path.
func (s *SystemService) BinaryPath() string {
	s.mu.RLock()
	configured := strings.TrimSpace(s.settings.BinaryPath)
	detected := strings.TrimSpace(s.binaryInfo.Path)
	found := s.binaryInfo.Found
	s.mu.RUnlock()

	if configured != "" {
		return configured
	}
	if found && detected != "" {
		return detected
	}
	return skyscraper.DetectBinary("")
}

// EffectivePathsForPlatform resolves the effective Skyscraper paths for platform
// using the current config.ini and resolved working folders.
func (s *SystemService) EffectivePathsForPlatform(platform string) (configini.EffectivePlatformPaths, error) {
	cfgPath := s.ConfigIniPath()
	doc, err := configini.Load(cfgPath)
	if err != nil {
		return configini.EffectivePlatformPaths{}, err
	}

	folders := s.Folders()
	configDir := filepath.Dir(cfgPath)
	if configDir == "" || configDir == "." {
		configDir = folders.Config
	}
	homeDir, _ := os.UserHomeDir()

	return configini.EffectivePaths(doc.Sections, platform, configDir, folders.Cache, homeDir), nil
}

// GetSettings returns the persisted application settings.
func (s *SystemService) GetSettings() (appconfig.Settings, error) {
	s.mu.RLock()
	path := s.settingsPath
	cached := s.settings
	s.mu.RUnlock()

	if path == "" {
		resolved, err := appconfig.DefaultPath()
		if err != nil {
			return cached, err
		}
		path = resolved
		s.mu.Lock()
		s.settingsPath = path
		s.mu.Unlock()
	}

	loaded, err := appconfig.Load(path)
	if err != nil {
		return cached, err
	}

	s.mu.Lock()
	s.settings = loaded
	s.mu.Unlock()
	return loaded, nil
}

// SaveSettings persists settings to disk and refreshes binary/folder resolution.
func (s *SystemService) SaveSettings(settings appconfig.Settings) (appconfig.Settings, error) {
	s.mu.RLock()
	path := s.settingsPath
	s.mu.RUnlock()

	if path == "" {
		resolved, err := appconfig.DefaultPath()
		if err != nil {
			return appconfig.Settings{}, err
		}
		path = resolved
	}

	if err := appconfig.Save(path, settings); err != nil {
		return appconfig.Settings{}, err
	}

	info := skyscraper.ProbeBinary(context.Background(), settings.BinaryPath)

	s.mu.Lock()
	s.settingsPath = path
	s.settings = settings
	s.binaryInfo = info
	s.folders = info.Folders
	s.mu.Unlock()

	return settings, nil
}

// ProbeBinary inspects the Skyscraper executable at pathOverride (or the configured/detected path when empty).
func (s *SystemService) ProbeBinary(pathOverride string) skyscraper.BinaryInfo {
	target := strings.TrimSpace(pathOverride)
	if target == "" {
		s.mu.RLock()
		target = strings.TrimSpace(s.settings.BinaryPath)
		s.mu.RUnlock()
	}

	info := skyscraper.ProbeBinary(context.Background(), target)
	if strings.TrimSpace(pathOverride) == "" {
		s.mu.Lock()
		s.binaryInfo = info
		s.folders = info.Folders
		s.mu.Unlock()
	}
	return info
}

// AutoDetectBinary locates Skyscraper (bundled sidecar, PATH, or standard install directories),
// probes it, and persists the detected binary setting.
func (s *SystemService) AutoDetectBinary() skyscraper.BinaryInfo {
	detected, source := skyscraper.DetectBinaryWithSource("")
	info := skyscraper.ProbeBinary(context.Background(), detected)
	if info.Found && source != "" {
		info.Source = source
	}

	if info.Found {
		s.mu.RLock()
		settingsPath := s.settingsPath
		updated := s.settings
		s.mu.RUnlock()

		if source == "bundled" {
			updated.BinaryPath = ""
		} else {
			updated.BinaryPath = info.Path
		}

		if settingsPath == "" {
			if resolved, err := appconfig.DefaultPath(); err == nil {
				settingsPath = resolved
			}
		}

		saved := false
		if settingsPath != "" {
			if err := appconfig.Save(settingsPath, updated); err == nil {
				saved = true
			}
		}

		s.mu.Lock()
		if saved {
			s.settingsPath = settingsPath
			s.settings = updated
		}
		s.binaryInfo = info
		s.folders = info.Folders
		s.mu.Unlock()

		return info
	}

	s.mu.Lock()
	s.binaryInfo = info
	s.folders = info.Folders
	s.mu.Unlock()

	return info
}

// UseBundledBinary clears any custom binary path setting so Merdeka follows
// the bundled Skyscraper sidecar, persists settings, and probes the binary.
func (s *SystemService) UseBundledBinary() (skyscraper.BinaryInfo, error) {
	s.mu.RLock()
	settingsPath := s.settingsPath
	updated := s.settings
	s.mu.RUnlock()

	if settingsPath == "" {
		resolved, err := appconfig.DefaultPath()
		if err != nil {
			return skyscraper.BinaryInfo{}, err
		}
		settingsPath = resolved
	}

	updated.BinaryPath = ""
	if err := appconfig.Save(settingsPath, updated); err != nil {
		return skyscraper.BinaryInfo{}, err
	}

	info := skyscraper.ProbeBinary(context.Background(), skyscraper.FindBundledBinary())

	s.mu.Lock()
	s.settingsPath = settingsPath
	s.settings = updated
	s.binaryInfo = info
	s.folders = info.Folders
	s.mu.Unlock()

	return info, nil
}

// ListPlatforms returns all supported Skyscraper platforms merged with any user peas.json overrides.
func (s *SystemService) ListPlatforms() ([]skyscraper.Platform, error) {
	return skyscraper.LoadPlatforms(s.Folders().Config)
}

// ListScrapers returns the catalog of supported Skyscraper scraper modules.
func (s *SystemService) ListScrapers() []skyscraper.ScraperModule {
	return skyscraper.ListScrapers()
}

// ListFrontends returns the catalog of supported Skyscraper output frontends.
func (s *SystemService) ListFrontends() []skyscraper.FrontendInfo {
	return skyscraper.ListFrontends()
}

// PickFile opens a native single-file chooser dialog.
func (s *SystemService) PickFile(title string, defaultDir string) (string, error) {
	app := s.getApp()
	if app == nil {
		return "", errors.New("application not initialized")
	}

	dlg := app.Dialog.OpenFile().
		SetTitle(title).
		CanChooseFiles(true).
		CanChooseDirectories(false)
	if dir, ok := resolveExistingDirectory(defaultDir); ok {
		dlg.SetDirectory(dir)
	}
	return dlg.PromptForSingleSelection()
}

// PickDirectory opens a native directory chooser dialog.
func (s *SystemService) PickDirectory(title string, defaultDir string) (string, error) {
	app := s.getApp()
	if app == nil {
		return "", errors.New("application not initialized")
	}

	dlg := app.Dialog.OpenFile().
		SetTitle(title).
		CanChooseFiles(false).
		CanChooseDirectories(true).
		CanCreateDirectories(true)
	if dir, ok := resolveExistingDirectory(defaultDir); ok {
		dlg.SetDirectory(dir)
	}
	return dlg.PromptForSingleSelection()
}

// RevealInFileManager opens the OS file manager at path.
func (s *SystemService) RevealInFileManager(path string) error {
	app := s.getApp()
	if app == nil {
		return errors.New("application not initialized")
	}
	if strings.TrimSpace(path) == "" {
		return errors.New("path is required")
	}
	return app.Env.OpenFileManager(path, false)
}

// EffectivePaths returns the resolved effective filesystem paths for platform.
func (s *SystemService) EffectivePaths(platform string) (configini.EffectivePlatformPaths, error) {
	return s.EffectivePathsForPlatform(platform)
}

func resolveExistingDirectory(raw string) (string, bool) {
	p := strings.TrimSpace(raw)
	if p == "" {
		return "", false
	}
	if p == "~" || strings.HasPrefix(p, "~/") {
		if homeDir, err := os.UserHomeDir(); err == nil && homeDir != "" {
			if p == "~" {
				p = homeDir
			} else {
				p = filepath.Join(homeDir, p[2:])
			}
		}
	}
	info, err := os.Stat(p)
	if err != nil {
		return "", false
	}
	if !info.IsDir() {
		p = filepath.Dir(p)
		info, err = os.Stat(p)
		if err != nil || !info.IsDir() {
			return "", false
		}
	}
	return p, true
}
