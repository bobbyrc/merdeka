package appconfig

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

// Settings stores persistent desktop application preferences for merdeka.
type Settings struct {
	BinaryPath    string `json:"binaryPath"`
	ConfigIniPath string `json:"configIniPath"`
	LastPlatform  string `json:"lastPlatform"`
	LastScraper   string `json:"lastScraper"`
	LastFrontend  string `json:"lastFrontend"`
	LastRomsRoot  string `json:"lastRomsRoot,omitempty"`
	LastLayout    string `json:"lastLayout,omitempty"`
}

// DefaultPath returns the default settings file path following XDG_CONFIG_HOME
// when set to an absolute path, otherwise ~/.config/merdeka/settings.json.
func DefaultPath() (string, error) {
	if xdg := os.Getenv("XDG_CONFIG_HOME"); xdg != "" && filepath.IsAbs(xdg) {
		return filepath.Join(xdg, "merdeka", "settings.json"), nil
	}
	homeDir, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(homeDir, ".config", "merdeka", "settings.json"), nil
}

// Load reads settings from path. If the file does not exist, it returns empty
// Settings and a nil error.
func Load(path string) (Settings, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) || os.IsNotExist(err) {
			return Settings{}, nil
		}
		return Settings{}, err
	}
	var s Settings
	if err := json.Unmarshal(data, &s); err != nil {
		return Settings{}, err
	}
	return s, nil
}

// Save writes settings as indented JSON atomically via a temporary file in the
// target directory with 0700 directory and 0600 file permissions.
func Save(path string, s Settings) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}

	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')

	tmp, err := os.CreateTemp(dir, ".settings-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()

	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}
