package services

import (
	"context"
	"errors"
	"strings"
	"sync"

	"github.com/bobbyrc/merdeka/internal/configini"
	"github.com/bobbyrc/merdeka/internal/skyscraper"
)

// ScraperAuthStatus reports whether a scraper has credentials configured
// without exposing the password or API key.
type ScraperAuthStatus struct {
	Configured bool   `json:"configured"`
	Username   string `json:"username,omitempty"`
}

// ConfigService provides Wails bindings for reading, validating, and saving config.ini.
type ConfigService struct {
	mu  sync.Mutex
	sys *SystemService
}

// NewConfigService creates a ConfigService backed by sys.
func NewConfigService(sys *SystemService) *ConfigService {
	return &ConfigService{sys: sys}
}

// GetSchema returns the complete Skyscraper/Gemba config.ini key specification.
func (c *ConfigService) GetSchema() []configini.KeySpec {
	return configini.Schema()
}

// Load reads and parses the active config.ini file.
func (c *ConfigService) Load() (configini.Document, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return configini.Load(c.sys.ConfigIniPath())
}

// SaveSections renders sections preserving existing comments and ordering, writes config.ini,
// and returns the reloaded Document.
func (c *ConfigService) SaveSections(sections []configini.Section) (configini.Document, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	path := c.sys.ConfigIniPath()
	existing, err := configini.Load(path)
	if err != nil {
		return configini.Document{}, err
	}
	if err := configini.Save(path, existing.Raw, sections); err != nil {
		return configini.Document{}, err
	}
	return configini.Load(path)
}

// SaveRaw writes raw config.ini text atomically and returns the reloaded Document.
func (c *ConfigService) SaveRaw(raw string) (configini.Document, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	path := c.sys.ConfigIniPath()
	if err := configini.SaveRaw(path, raw); err != nil {
		return configini.Document{}, err
	}
	return configini.Load(path)
}

// GetScraperAuthStatus inspects [<scraper>] userCreds in config.ini without returning secrets.
func (c *ConfigService) GetScraperAuthStatus(scraper string) (ScraperAuthStatus, error) {
	scraper = strings.TrimSpace(scraper)
	if scraper == "" {
		return ScraperAuthStatus{}, errors.New("scraper is required")
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	doc, err := configini.Load(c.sys.ConfigIniPath())
	if err != nil {
		return ScraperAuthStatus{}, err
	}

	var userCreds string
	if idx := findConfigSectionIndex(doc.Sections, scraper); idx >= 0 {
		userCreds = strings.TrimSpace(doc.Sections[idx].Values["userCreds"])
	}
	if userCreds == "" {
		return ScraperAuthStatus{Configured: false}, nil
	}
	if before, _, ok := strings.Cut(userCreds, ":"); ok {
		return ScraperAuthStatus{
			Configured: true,
			Username:   before,
		}, nil
	}
	return ScraperAuthStatus{Configured: true}, nil
}

// SaveScraperCreds sets or removes [<scraper>] userCreds in config.ini.
func (c *ConfigService) SaveScraperCreds(scraper string, creds string) error {
	scraper = strings.TrimSpace(scraper)
	if scraper == "" {
		return errors.New("scraper is required")
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	path := c.sys.ConfigIniPath()
	doc, err := configini.Load(path)
	if err != nil {
		return err
	}

	trimmed := strings.TrimSpace(creds)
	sections := doc.Sections
	idx := findConfigSectionIndex(sections, scraper)
	if idx < 0 {
		if trimmed == "" {
			return nil
		}
		sections = append(sections, configini.Section{
			Name:   scraper,
			Kind:   configini.KindScraper,
			Values: make(map[string]string),
		})
		idx = len(sections) - 1
	}

	if sections[idx].Values == nil {
		sections[idx].Values = make(map[string]string)
	}
	if trimmed == "" {
		delete(sections[idx].Values, "userCreds")
	} else {
		sections[idx].Values["userCreds"] = trimmed
	}

	return configini.Save(path, doc.Raw, sections)
}

func findConfigSectionIndex(sections []configini.Section, name string) int {
	for i := range sections {
		if sections[i].Name == name {
			return i
		}
	}
	for i := range sections {
		if strings.EqualFold(sections[i].Name, name) {
			return i
		}
	}
	return -1
}

// Validate validates config.ini sections against the schema.
func (c *ConfigService) Validate(sections []configini.Section) []configini.ValidationIssue {
	issues := configini.Validate(sections)
	if issues == nil {
		return []configini.ValidationIssue{}
	}
	return issues
}

// InferSectionKind classifies a section name as main, platform, frontend, or scraper.
func (c *ConfigService) InferSectionKind(name string) configini.SectionKind {
	return configini.InferSectionKind(name)
}

// VerifyScreenScraperLogin verifies ScreenScraper credentials using the configured
// Skyscraper binary, falling back to [screenscraper] userCreds in config.ini when
// credsOverride is empty.
func (c *ConfigService) VerifyScreenScraperLogin(credsOverride string) (skyscraper.ScreenScraperCheckResult, error) {
	binaryPath := c.sys.BinaryPath()
	if binaryPath == "" {
		return skyscraper.ScreenScraperCheckResult{
			Valid:   false,
			Status:  "error",
			Message: "Skyscraper binary not configured",
		}, nil
	}

	creds := strings.TrimSpace(credsOverride)
	if creds == "" {
		c.mu.Lock()
		doc, err := configini.Load(c.sys.ConfigIniPath())
		c.mu.Unlock()
		if err != nil {
			return skyscraper.ScreenScraperCheckResult{}, err
		}
		if idx := findConfigSectionIndex(doc.Sections, "screenscraper"); idx >= 0 {
			creds = strings.TrimSpace(doc.Sections[idx].Values["userCreds"])
		}
		if creds == "" {
			return skyscraper.ScreenScraperCheckResult{
				Valid:   false,
				Status:  "invalid",
				Message: "No ScreenScraper credentials entered or saved",
			}, nil
		}
	}

	res := skyscraper.VerifyScreenScraperLogin(context.Background(), binaryPath, creds)
	return res, nil
}
