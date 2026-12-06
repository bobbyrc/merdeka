package configini

import (
	"slices"
	"strings"
)

// SectionKind classifies a config.ini section.
type SectionKind string

const (
	KindMain     SectionKind = "main"
	KindPlatform SectionKind = "platform"
	KindFrontend SectionKind = "frontend"
	KindScraper  SectionKind = "scraper"
)

// KeySpec describes a Skyscraper/Gemba config.ini configuration key.
type KeySpec struct {
	Key          string        `json:"key"`
	Type         string        `json:"type"` // "string" | "bool" | "int" | "path" | "enum"
	Sections     []SectionKind `json:"sections"`
	Default      string        `json:"default"`
	Group        string        `json:"group"` // e.g. "Paths", "Scraping", "Cache & Media", "Gamelist & Naming", "Frontend", "Credentials", "Advanced"
	Description  string        `json:"description"`
	Min          *int          `json:"min,omitempty"`
	Max          *int          `json:"max,omitempty"`
	Options      []string      `json:"options,omitempty"`
	Secret       bool          `json:"secret,omitempty"`
	FrontendOnly []string      `json:"frontendOnly,omitempty"`
	ScraperOnly  []string      `json:"scraperOnly,omitempty"`
}

var knownFrontends = map[string]struct{}{
	"emulationstation": {},
	"esde":             {},
	"retrobat":         {},
	"batocera":         {},
	"attractmode":      {},
	"pegasus":          {},
	"retroarch":        {},
}

var knownScrapers = map[string]struct{}{
	"screenscraper":   {},
	"thegamesdb":      {},
	"tgdb":            {},
	"igdb":            {},
	"mobygames":       {},
	"arcadedb":        {},
	"openretro":       {},
	"worldofspectrum": {},
	"zxinfo":          {},
	"wos":             {},
	"import":          {},
	"gamebase":        {},
	"esgamelist":      {},
}

// InferSectionKind classifies a section name as main, frontend, scraper, or platform.
func InferSectionKind(name string) SectionKind {
	normalized := strings.ToLower(strings.TrimSpace(name))
	if normalized == "main" {
		return KindMain
	}
	if _, ok := knownFrontends[normalized]; ok {
		return KindFrontend
	}
	if _, ok := knownScrapers[normalized]; ok {
		return KindScraper
	}
	return KindPlatform
}

func intPtr(v int) *int {
	return &v
}

func cloneSpec(s KeySpec) KeySpec {
	out := s
	if s.Sections != nil {
		out.Sections = slices.Clone(s.Sections)
	}
	if s.Options != nil {
		out.Options = slices.Clone(s.Options)
	}
	if s.FrontendOnly != nil {
		out.FrontendOnly = slices.Clone(s.FrontendOnly)
	}
	if s.ScraperOnly != nil {
		out.ScraperOnly = slices.Clone(s.ScraperOnly)
	}
	if s.Min != nil {
		out.Min = intPtr(*s.Min)
	}
	if s.Max != nil {
		out.Max = intPtr(*s.Max)
	}
	return out
}

var schemaSpecs = []KeySpec{
	// Paths
	{
		Key:         "inputFolder",
		Type:        "path",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Group:       "Paths",
		Description: "Base folder containing ROMs to scrape or generate gamelists from.",
	},
	{
		Key:         "cacheFolder",
		Type:        "path",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Paths",
		Description: "Folder where Skyscraper stores its local resource cache.",
	},
	{
		Key:         "gameListFolder",
		Type:        "path",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Group:       "Paths",
		Description: "Output folder for generated frontend gamelist files.",
	},
	{
		Key:         "mediaFolder",
		Type:        "path",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Group:       "Paths",
		Description: "Output folder for generated media assets (covers, screenshots, marquees, wheels, videos).",
	},
	{
		Key:         "artworkXml",
		Type:        "path",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Default:     "artwork.xml",
		Group:       "Paths",
		Description: "Path to the artwork compositor XML definition file.",
	},
	{
		Key:         "importFolder",
		Type:        "path",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Paths",
		Description: "Folder containing local metadata and media for the import scraper module.",
	},
	{
		Key:         "gameBaseFile",
		Type:        "path",
		Sections:    []SectionKind{KindPlatform},
		Group:       "Paths",
		Description: "Path to a GameBase database file for the gamebase scraper module.",
	},
	{
		Key:         "scummIni",
		Type:        "path",
		Sections:    []SectionKind{KindMain},
		Group:       "Paths",
		Description: "Path to scummvm.ini used to resolve ScummVM game titles.",
	},
	{
		Key:         "includeFrom",
		Type:        "path",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Paths",
		Description: "File listing ROM filenames or patterns to include.",
	},
	{
		Key:         "excludeFrom",
		Type:        "path",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Paths",
		Description: "File listing ROM filenames or patterns to exclude.",
	},

	// Frontend
	{
		Key:         "frontend",
		Type:        "enum",
		Sections:    []SectionKind{KindMain},
		Default:     "emulationstation",
		Options:     []string{"emulationstation", "esde", "retrobat", "batocera", "attractmode", "pegasus", "retroarch"},
		Group:       "Frontend",
		Description: "Target frontend format for gamelist generation and default paths.",
	},
	{
		Key:         "gameListFilename",
		Type:        "string",
		Sections:    []SectionKind{KindFrontend},
		Group:       "Frontend",
		Description: "Custom filename for the generated gamelist.",
	},
	{
		Key:         "gameListBackup",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindFrontend},
		Default:     "false",
		Group:       "Frontend",
		Description: "Create a backup of an existing gamelist before overwriting it.",
	},
	{
		Key:          "gameListVariants",
		Type:         "string",
		Sections:     []SectionKind{KindFrontend},
		Group:        "Frontend",
		FrontendOnly: []string{"emulationstation"},
		Description:  "EmulationStation gamelist variants to include when generating.",
	},
	{
		Key:          "mediaFolderHidden",
		Type:         "bool",
		Sections:     []SectionKind{KindFrontend},
		Default:      "false",
		Group:        "Frontend",
		FrontendOnly: []string{"emulationstation", "retrobat"},
		Description:  "Use a hidden .media folder instead of media when mediaFolder is defaulted.",
	},
	{
		Key:          "addFolders",
		Type:         "bool",
		Sections:     []SectionKind{KindFrontend},
		Default:      "false",
		Group:        "Frontend",
		FrontendOnly: []string{"emulationstation", "esde", "retrobat"},
		Description:  "Include folder entries in the generated gamelist.",
	},
	{
		Key:          "emulator",
		Type:         "string",
		Sections:     []SectionKind{KindMain, KindPlatform, KindFrontend},
		Group:        "Frontend",
		FrontendOnly: []string{"attractmode"},
		Description:  "Emulator name written into Attract-Mode romlists.",
	},
	{
		Key:          "launch",
		Type:         "string",
		Sections:     []SectionKind{KindMain, KindPlatform, KindFrontend},
		Group:        "Frontend",
		FrontendOnly: []string{"pegasus"},
		Description:  "Launch command template written into Pegasus metadata files.",
	},
	{
		Key:          "raExtra",
		Type:         "string",
		Sections:     []SectionKind{KindPlatform, KindFrontend},
		Group:        "Frontend",
		FrontendOnly: []string{"retroarch"},
		Description:  "Extra RetroArch playlist JSON fields or core metadata.",
	},

	// Credentials
	{
		Key:         "userCreds",
		Type:        "string",
		Sections:    []SectionKind{KindScraper},
		Group:       "Credentials",
		Secret:      true,
		Description: "Scraper authentication credentials (for example user:password or API key).",
	},

	// Scraping
	{
		Key:         "platform",
		Type:        "string",
		Sections:    []SectionKind{KindMain},
		Group:       "Scraping",
		Description: "Default platform identifier if not passed on the command line.",
	},
	{
		Key:         "threads",
		Type:        "int",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "4",
		Min:         intPtr(1),
		Max:         intPtr(8),
		Group:       "Scraping",
		Description: "Number of concurrent scraping worker threads.",
	},
	{
		Key:         "minMatch",
		Type:        "int",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "65",
		Min:         intPtr(1),
		Max:         intPtr(100),
		Group:       "Scraping",
		Description: "Minimum title similarity percentage (1-100) required for a match.",
	},
	{
		Key:         "maxFails",
		Type:        "int",
		Sections:    []SectionKind{KindMain},
		Default:     "42",
		Min:         intPtr(1),
		Max:         intPtr(200),
		Group:       "Scraping",
		Description: "Maximum consecutive initial scraping failures before aborting.",
	},
	{
		Key:         "maxLength",
		Type:        "int",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend, KindScraper},
		Default:     "2500",
		Min:         intPtr(1),
		Max:         intPtr(10000),
		Group:       "Scraping",
		Description: "Maximum character length for game descriptions.",
	},
	{
		Key:         "interactive",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "false",
		Group:       "Scraping",
		Description: "Prompt interactively to pick among multiple candidate matches.",
	},
	{
		Key:         "onlyMissing",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "false",
		Group:       "Scraping",
		Description: "Only scrape files that do not yet have cached data from any module.",
	},
	{
		Key:         "cacheRefresh",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindScraper},
		Default:     "false",
		Group:       "Scraping",
		Description: "Force refreshing existing cached resources from the scraper.",
	},
	{
		Key:         "unattend",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend, KindScraper},
		Default:     "false",
		Group:       "Scraping",
		Description: "Run non-interactively without prompting for confirmation.",
	},
	{
		Key:         "unattendSkip",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend, KindScraper},
		Default:     "false",
		Group:       "Scraping",
		Description: "Skip existing gamelist entries when running unattended.",
	},
	{
		Key:         "pretend",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Default:     "false",
		Group:       "Scraping",
		Description: "Simulate gamelist generation without writing files.",
	},
	{
		Key:         "skipped",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Default:     "false",
		Group:       "Scraping",
		Description: "Include ROMs with no scraped metadata in the generated gamelist.",
	},
	{
		Key:         "region",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Scraping",
		Description: "Preferred primary region code (e.g., us, eu, jp).",
	},
	{
		Key:         "regionPrios",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Scraping",
		Description: "Comma-separated priority list of region codes.",
	},
	{
		Key:         "regionFromFilename",
		Type:        "enum",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Default:     "inline",
		Options:     []string{"inline", "first", "off"},
		Group:       "Scraping",
		Description: "How region hints are extracted from ROM filenames.",
	},
	{
		Key:         "lang",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Scraping",
		Description: "Preferred primary language code (e.g., en, de, fr).",
	},
	{
		Key:         "langPrios",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Scraping",
		Description: "Comma-separated priority list of language codes.",
	},
	{
		Key:         "searchStem",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Scraping",
		Description: "Custom search stem override for scraping queries.",
	},
	{
		Key:         "ignoreYearInFilename",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Default:     "false",
		Group:       "Scraping",
		Description: "Ignore release years in parentheses when matching filenames.",
	},
	{
		Key:         "keepDiscInfo",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Default:     "false",
		Group:       "Scraping",
		Description: "Keep disc or disk information from filenames in game titles.",
	},
	{
		Key:         "subdirs",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Default:     "true",
		Group:       "Scraping",
		Description: "Recursively scan subdirectories inside inputFolder.",
	},
	{
		Key:         "unpack",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Default:     "false",
		Group:       "Scraping",
		Description: "Extract compressed ROM archives temporarily to compute inner checksums.",
	},
	{
		Key:         "addExtensions",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Scraping",
		Description: "Additional file extensions to recognize for the platform.",
	},
	{
		Key:         "extensions",
		Type:        "string",
		Sections:    []SectionKind{KindPlatform},
		Group:       "Scraping",
		Description: "Override the complete list of supported file extensions for a platform.",
	},
	{
		Key:         "includePattern",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Group:       "Scraping",
		Description: "Glob/regex pattern of ROM filenames to include.",
	},
	{
		Key:         "excludePattern",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Group:       "Scraping",
		Description: "Glob/regex pattern of ROM filenames to exclude.",
	},
	{
		Key:         "startAt",
		Type:        "string",
		Sections:    []SectionKind{KindPlatform, KindFrontend},
		Group:       "Scraping",
		Description: "Start processing at the specified ROM filename.",
	},
	{
		Key:         "endAt",
		Type:        "string",
		Sections:    []SectionKind{KindPlatform, KindFrontend},
		Group:       "Scraping",
		Description: "Stop processing after the specified ROM filename.",
	},

	// Cache & Media
	{
		Key:         "cacheCovers",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "true",
		Group:       "Cache & Media",
		Description: "Download and cache cover artwork.",
	},
	{
		Key:         "cacheScreenshots",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "true",
		Group:       "Cache & Media",
		Description: "Download and cache screenshot artwork.",
	},
	{
		Key:         "cacheWheels",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "true",
		Group:       "Cache & Media",
		Description: "Download and cache wheel logo artwork.",
	},
	{
		Key:         "cacheMarquees",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "true",
		Group:       "Cache & Media",
		Description: "Download and cache marquee artwork.",
	},
	{
		Key:         "cacheTextures",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "true",
		Group:       "Cache & Media",
		Description: "Download and cache texture/cartridge artwork.",
	},
	{
		Key:         "cacheResize",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "true",
		Group:       "Cache & Media",
		Description: "Resize cached images to save disk space.",
	},
	{
		Key:         "jpgQuality",
		Type:        "int",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "95",
		Min:         intPtr(1),
		Max:         intPtr(100),
		Group:       "Cache & Media",
		Description: "JPEG compression quality (1-100) for composited images.",
	},
	{
		Key:         "videos",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend, KindScraper},
		Default:     "false",
		Group:       "Cache & Media",
		Description: "Download, cache, and export game preview videos.",
	},
	{
		Key:         "videoSizeLimit",
		Type:        "int",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "100",
		Min:         intPtr(1),
		Max:         intPtr(10000),
		Group:       "Cache & Media",
		Description: "Maximum video file size in megabytes to download and cache.",
	},
	{
		Key:         "videoConvertCommand",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindScraper},
		Group:       "Cache & Media",
		Description: "External command template used to transcode cached videos.",
	},
	{
		Key:         "videoConvertExtension",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindScraper},
		Group:       "Cache & Media",
		Description: "Output file extension produced by videoConvertCommand.",
	},
	{
		Key:         "videoPreferNormalized",
		Type:        "bool",
		Sections:    []SectionKind{KindScraper},
		Default:     "true",
		Group:       "Cache & Media",
		ScraperOnly: []string{"screenscraper"},
		Description: "Prefer ScreenScraper normalized video streams when available.",
	},
	{
		Key:         "manuals",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Default:     "false",
		Group:       "Cache & Media",
		Description: "Download and cache game manuals.",
	},
	{
		Key:         "fanarts",
		Type:        "bool",
		Sections:    []SectionKind{KindMain},
		Default:     "false",
		Group:       "Cache & Media",
		Description: "Download and cache fanart images.",
	},
	{
		Key:         "backcovers",
		Type:        "bool",
		Sections:    []SectionKind{KindMain},
		Default:     "false",
		Group:       "Cache & Media",
		Description: "Download and cache back cover artwork.",
	},
	{
		Key:         "cropBlack",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Default:     "true",
		Group:       "Cache & Media",
		Description: "Automatically crop black borders around screenshots.",
	},
	{
		Key:         "symlink",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Default:     "false",
		Group:       "Cache & Media",
		Description: "Create symbolic links instead of copying cached videos to mediaFolder.",
	},

	// Gamelist & Naming
	{
		Key:         "brackets",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Default:     "true",
		Group:       "Gamelist & Naming",
		Description: "Include bracketed and parenthesized tags (region, revision) in game names.",
	},
	{
		Key:         "theInFront",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Default:     "false",
		Group:       "Gamelist & Naming",
		Description: "Move trailing ', The' to the front of game titles.",
	},
	{
		Key:         "forceFilename",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Default:     "false",
		Group:       "Gamelist & Naming",
		Description: "Use the ROM filename instead of the scraped title in gamelists.",
	},
	{
		Key:         "nameTemplate",
		Type:        "string",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Group:       "Gamelist & Naming",
		Description: "Template string controlling how gamelist entry titles are formatted.",
	},
	{
		Key:         "relativePaths",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform},
		Default:     "false",
		Group:       "Gamelist & Naming",
		Description: "Write relative ROM and media paths in generated gamelists.",
	},
	{
		Key:         "tidyDesc",
		Type:        "bool",
		Sections:    []SectionKind{KindMain, KindPlatform, KindScraper},
		Default:     "true",
		Group:       "Gamelist & Naming",
		Description: "Clean up whitespace and formatting artifacts in scraped descriptions.",
	},
	{
		Key:         "innerBracketsReplace",
		Type:        "string",
		Sections:    []SectionKind{KindMain},
		Group:       "Gamelist & Naming",
		Description: "Replacement string for inner square brackets in titles.",
	},
	{
		Key:         "innerParenthesesReplace",
		Type:        "string",
		Sections:    []SectionKind{KindMain},
		Group:       "Gamelist & Naming",
		Description: "Replacement string for inner parentheses in titles.",
	},

	// Advanced
	{
		Key:         "verbosity",
		Type:        "int",
		Sections:    []SectionKind{KindMain, KindPlatform, KindFrontend},
		Default:     "0",
		Min:         intPtr(0),
		Max:         intPtr(3),
		Group:       "Advanced",
		Description: "Output verbosity level (0-3).",
	},
	{
		Key:         "hints",
		Type:        "bool",
		Sections:    []SectionKind{KindMain},
		Default:     "true",
		Group:       "Advanced",
		Description: "Display helpful runtime hints in Skyscraper output.",
	},
	{
		Key:         "spaceCheck",
		Type:        "bool",
		Sections:    []SectionKind{KindMain},
		Default:     "true",
		Group:       "Advanced",
		Description: "Check available disk space before scraping and caching.",
	},
}

var schemaByKey = func() map[string]KeySpec {
	m := make(map[string]KeySpec, len(schemaSpecs))
	for _, spec := range schemaSpecs {
		m[spec.Key] = spec
	}
	return m
}()

// Schema returns a copy of all known Skyscraper/Gemba config.ini key specifications.
func Schema() []KeySpec {
	out := make([]KeySpec, len(schemaSpecs))
	for i, spec := range schemaSpecs {
		out[i] = cloneSpec(spec)
	}
	return out
}
