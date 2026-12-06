package appconfig

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDefaultPath(t *testing.T) {
	t.Run("uses absolute XDG_CONFIG_HOME", func(t *testing.T) {
		xdg := filepath.Join(t.TempDir(), "xdg-cfg")
		t.Setenv("XDG_CONFIG_HOME", xdg)

		got, err := DefaultPath()
		if err != nil {
			t.Fatalf("DefaultPath() error = %v", err)
		}
		want := filepath.Join(xdg, "merdeka", "settings.json")
		if got != want {
			t.Fatalf("DefaultPath() = %q, want %q", got, want)
		}
	})

	t.Run("ignores relative XDG_CONFIG_HOME", func(t *testing.T) {
		t.Setenv("XDG_CONFIG_HOME", "relative/config")
		home, err := os.UserHomeDir()
		if err != nil {
			t.Fatalf("UserHomeDir() error = %v", err)
		}

		got, err := DefaultPath()
		if err != nil {
			t.Fatalf("DefaultPath() error = %v", err)
		}
		want := filepath.Join(home, ".config", "merdeka", "settings.json")
		if got != want {
			t.Fatalf("DefaultPath() = %q, want %q", got, want)
		}
	})

	t.Run("falls back to home .config when XDG_CONFIG_HOME empty", func(t *testing.T) {
		t.Setenv("XDG_CONFIG_HOME", "")
		home, err := os.UserHomeDir()
		if err != nil {
			t.Fatalf("UserHomeDir() error = %v", err)
		}

		got, err := DefaultPath()
		if err != nil {
			t.Fatalf("DefaultPath() error = %v", err)
		}
		want := filepath.Join(home, ".config", "merdeka", "settings.json")
		if got != want {
			t.Fatalf("DefaultPath() = %q, want %q", got, want)
		}
	})
}

func TestLoadMissingFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "does-not-exist", "settings.json")
	got, err := Load(path)
	if err != nil {
		t.Fatalf("Load() error = %v, want nil", err)
	}
	if got != (Settings{}) {
		t.Fatalf("Load() = %+v, want zero Settings", got)
	}
}

func TestLoadInvalidJSON(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	if err := os.WriteFile(path, []byte("{not json"), 0o600); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if _, err := Load(path); err == nil {
		t.Fatal("Load() error = nil, want error for invalid JSON")
	}
}

func TestSaveAndLoadRoundTrip(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "nested", "merdeka")
	path := filepath.Join(dir, "settings.json")

	want := Settings{
		BinaryPath:    "/opt/homebrew/bin/Skyscraper",
		ConfigIniPath: "/Users/test/.config/skyscraper/config.ini",
		LastPlatform:  "snes",
		LastScraper:   "screenscraper",
		LastFrontend:  "esde",
		LastRomsRoot:  "/Volumes/ROMS",
		LastLayout:    "batocera",
	}

	if err := Save(path, want); err != nil {
		t.Fatalf("Save() error = %v", err)
	}

	dirInfo, err := os.Stat(dir)
	if err != nil {
		t.Fatalf("Stat(dir) error = %v", err)
	}
	if perm := dirInfo.Mode().Perm(); perm != 0o700 {
		t.Fatalf("dir perm = %o, want 0700", perm)
	}

	fileInfo, err := os.Stat(path)
	if err != nil {
		t.Fatalf("Stat(file) error = %v", err)
	}
	if perm := fileInfo.Mode().Perm(); perm != 0o600 {
		t.Fatalf("file perm = %o, want 0600", perm)
	}

	got, err := Load(path)
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	if got != want {
		t.Fatalf("Load() = %+v, want %+v", got, want)
	}

	// Overwrite atomically with updated values.
	want.LastPlatform = "megadrive"
	if err := Save(path, want); err != nil {
		t.Fatalf("Save(overwrite) error = %v", err)
	}
	got, err = Load(path)
	if err != nil {
		t.Fatalf("Load(overwrite) error = %v", err)
	}
	if got != want {
		t.Fatalf("Load(overwrite) = %+v, want %+v", got, want)
	}

	// Ensure no stray temp files remain.
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir() error = %v", err)
	}
	if len(entries) != 1 || entries[0].Name() != "settings.json" {
		t.Fatalf("unexpected directory entries: %v", entries)
	}
}
