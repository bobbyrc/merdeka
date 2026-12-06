package skyscraper

import (
	_ "embed"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
)

//go:embed assets/peas.json
var embeddedPeasJSON []byte

// Platform describes a supported emulation system from Skyscraper's peas.json.
type Platform struct {
	ID              string   `json:"id"`
	Aliases         []string `json:"aliases"`
	Formats         []string `json:"formats"`
	RetroArchDBName string   `json:"retroarchDbName,omitempty"`
}

// ScraperModule describes a scraping source supported by Skyscraper.
type ScraperModule struct {
	ID                  string   `json:"id"`
	Name                string   `json:"name"`
	Aliases             []string `json:"aliases,omitempty"`
	Type                string   `json:"type"`      // "online" | "local"
	CredsMode           string   `json:"credsMode"` // "none" | "optional" | "required"
	CredsHint           string   `json:"credsHint,omitempty"`
	SupportsInteractive bool     `json:"supportsInteractive"`
	MaxThreads          int      `json:"maxThreads"` // 0 means user-configurable (1-8)
	RateNote            string   `json:"rateNote,omitempty"`
}

// FrontendInfo describes an output frontend target supported by Skyscraper.
type FrontendInfo struct {
	ID                      string `json:"id"`
	Name                    string `json:"name"`
	DefaultGameListFilename string `json:"defaultGameListFilename"`
	DefaultInputPattern     string `json:"defaultInputPattern"`
	DefaultGameListPattern  string `json:"defaultGameListPattern"`
	ExtraLabel              string `json:"extraLabel,omitempty"`
}

type rawPlatform struct {
	Aliases         []string `json:"aliases"`
	Formats         []string `json:"formats"`
	RetroArchDBName string   `json:"retroarch_dbname"`
}

// LoadPlatforms loads the embedded peas.json platform catalog and, if configDir
// is non-empty, applies per-key overrides from <configDir>/peas.json and
// <configDir>/peas_local.json when present. The returned slice is sorted by ID.
func LoadPlatforms(configDir string) ([]Platform, error) {
	merged := make(map[string]rawPlatform)
	if err := json.Unmarshal(embeddedPeasJSON, &merged); err != nil {
		return nil, err
	}

	if configDir != "" {
		for _, filename := range []string{"peas.json", "peas_local.json"} {
			if err := overlayPlatformsFile(filepath.Join(configDir, filename), merged); err != nil {
				return nil, err
			}
		}
	}

	platforms := make([]Platform, 0, len(merged))
	for id, raw := range merged {
		aliases := raw.Aliases
		if aliases == nil {
			aliases = []string{}
		}
		formats := raw.Formats
		if formats == nil {
			formats = []string{}
		}
		platforms = append(platforms, Platform{
			ID:              id,
			Aliases:         aliases,
			Formats:         formats,
			RetroArchDBName: raw.RetroArchDBName,
		})
	}

	sort.Slice(platforms, func(i, j int) bool {
		return platforms[i].ID < platforms[j].ID
	})
	return platforms, nil
}

func overlayPlatformsFile(path string, dst map[string]rawPlatform) error {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) || os.IsNotExist(err) {
			return nil
		}
		return err
	}
	var overlay map[string]rawPlatform
	if err := json.Unmarshal(data, &overlay); err != nil {
		return err
	}
	for k, v := range overlay {
		dst[k] = v
	}
	return nil
}

// ListScrapers returns the catalog of Gemba/Skyscraper scraping modules.
func ListScrapers() []ScraperModule {
	return []ScraperModule{
		{
			ID:                  "screenscraper",
			Name:                "ScreenScraper",
			Type:                "online",
			CredsMode:           "optional",
			CredsHint:           "USER:PASS",
			SupportsInteractive: false,
			MaxThreads:          0,
			RateNote:            "1 thread anonymous; up to account limit with credentials",
		},
		{
			ID:                  "thegamesdb",
			Name:                "TheGamesDB",
			Aliases:             []string{"tgdb"},
			Type:                "online",
			CredsMode:           "optional",
			CredsHint:           "API_KEY",
			SupportsInteractive: true,
			MaxThreads:          0,
			RateNote:            "1000 req/month on shared public key",
		},
		{
			ID:                  "igdb",
			Name:                "IGDB",
			Type:                "online",
			CredsMode:           "required",
			CredsHint:           "CLIENTID:SECRETKEY",
			SupportsInteractive: true,
			MaxThreads:          4,
			RateNote:            "Max 4 threads / 4 req/sec",
		},
		{
			ID:                  "mobygames",
			Name:                "MobyGames",
			Type:                "online",
			CredsMode:           "required",
			CredsHint:           "API_KEY",
			SupportsInteractive: true,
			MaxThreads:          1,
			RateNote:            "1 thread, 1 req / 5s (Hobbyist APIv2)",
		},
		{
			ID:                  "arcadedb",
			Name:                "ArcadeDB",
			Type:                "online",
			CredsMode:           "none",
			SupportsInteractive: false,
			MaxThreads:          1,
			RateNote:            "Arcade/MAME systems, 1 thread",
		},
		{
			ID:                  "openretro",
			Name:                "OpenRetro",
			Type:                "online",
			CredsMode:           "none",
			SupportsInteractive: true,
			MaxThreads:          1,
			RateNote:            "Amiga / retro systems, 1 thread",
		},
		{
			ID:                  "worldofspectrum",
			Name:                "ZXInfo (World of Spectrum)",
			Aliases:             []string{"zxinfo", "wos"},
			Type:                "online",
			CredsMode:           "none",
			SupportsInteractive: true,
			MaxThreads:          0,
			RateNote:            "ZX Spectrum",
		},
		{
			ID:                  "import",
			Name:                "Local Import",
			Type:                "local",
			CredsMode:           "none",
			SupportsInteractive: false,
			MaxThreads:          0,
			RateNote:            "Imports custom data from import/ folder",
		},
		{
			ID:                  "gamebase",
			Name:                "GameBase DB",
			Type:                "local",
			CredsMode:           "none",
			SupportsInteractive: true,
			MaxThreads:          1,
			RateNote:            "Requires gameBaseFile in [<platform>]",
		},
		{
			ID:                  "esgamelist",
			Name:                "ES Gamelist",
			Type:                "local",
			CredsMode:           "none",
			SupportsInteractive: false,
			MaxThreads:          1,
			RateNote:            "Reads existing gamelist.xml into cache",
		},
	}
}

// ListFrontends returns the catalog of output frontends supported by Skyscraper.
func ListFrontends() []FrontendInfo {
	return []FrontendInfo{
		{
			ID:                      "emulationstation",
			Name:                    "EmulationStation",
			DefaultGameListFilename: "gamelist.xml",
			DefaultInputPattern:     "~/RetroPie/roms/<platform>",
			DefaultGameListPattern:  "~/.emulationstation/gamelists/<platform>",
		},
		{
			ID:                      "esde",
			Name:                    "ES-DE",
			DefaultGameListFilename: "gamelist.xml",
			DefaultInputPattern:     "~/ROMs/<platform>",
			DefaultGameListPattern:  "~/ES-DE/gamelists/<platform>",
		},
		{
			ID:                      "retrobat",
			Name:                    "RetroBat",
			DefaultGameListFilename: "gamelist.xml",
			DefaultInputPattern:     "roms/<platform>",
			DefaultGameListPattern:  "roms/<platform>",
		},
		{
			ID:                      "batocera",
			Name:                    "Batocera",
			DefaultGameListFilename: "gamelist.xml",
			DefaultInputPattern:     "/userdata/roms/<platform>",
			DefaultGameListPattern:  "/userdata/roms/<platform>",
		},
		{
			ID:                      "attractmode",
			Name:                    "Attract-Mode",
			DefaultGameListFilename: "<platform>.txt",
			DefaultInputPattern:     "~/roms/<platform>",
			DefaultGameListPattern:  "~/.attract/romlists",
			ExtraLabel:              "Emulator (-e)",
		},
		{
			ID:                      "pegasus",
			Name:                    "Pegasus",
			DefaultGameListFilename: "metadata.pegasus.txt",
			DefaultInputPattern:     "~/roms/<platform>",
			DefaultGameListPattern:  "~/roms/<platform>",
			ExtraLabel:              "Launch Command (-e)",
		},
		{
			ID:                      "retroarch",
			Name:                    "RetroArch",
			DefaultGameListFilename: "<platform>.lpl",
			DefaultInputPattern:     "~/roms/<platform>",
			DefaultGameListPattern:  "~/.config/retroarch/playlists",
			ExtraLabel:              "Core Path;Core Name (-e)",
		},
	}
}
