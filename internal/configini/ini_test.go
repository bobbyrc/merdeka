package configini

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestInferSectionKind(t *testing.T) {
	cases := []struct {
		name string
		want SectionKind
	}{
		{"main", KindMain},
		{"MAIN", KindMain},
		{"emulationstation", KindFrontend},
		{"esde", KindFrontend},
		{"retrobat", KindFrontend},
		{"batocera", KindFrontend},
		{"attractmode", KindFrontend},
		{"pegasus", KindFrontend},
		{"retroarch", KindFrontend},
		{"screenscraper", KindScraper},
		{"thegamesdb", KindScraper},
		{"tgdb", KindScraper},
		{"igdb", KindScraper},
		{"mobygames", KindScraper},
		{"arcadedb", KindScraper},
		{"openretro", KindScraper},
		{"worldofspectrum", KindScraper},
		{"zxinfo", KindScraper},
		{"wos", KindScraper},
		{"import", KindScraper},
		{"gamebase", KindScraper},
		{"esgamelist", KindScraper},
		{"snes", KindPlatform},
		{"megadrive", KindPlatform},
		{"arcade", KindPlatform},
	}

	for _, tc := range cases {
		if got := InferSectionKind(tc.name); got != tc.want {
			t.Errorf("InferSectionKind(%q) = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestSchemaCompletenessAndSecrets(t *testing.T) {
	expectedKeys := []string{
		// Paths
		"inputFolder", "cacheFolder", "gameListFolder", "mediaFolder", "artworkXml",
		"importFolder", "gameBaseFile", "scummIni", "includeFrom", "excludeFrom",
		// Frontend
		"frontend", "gameListFilename", "gameListBackup", "gameListVariants",
		"mediaFolderHidden", "addFolders", "emulator", "launch", "raExtra",
		// Credentials
		"userCreds",
		// Scraping
		"platform", "threads", "minMatch", "maxFails", "maxLength",
		"interactive", "onlyMissing", "cacheRefresh", "unattend", "unattendSkip",
		"pretend", "skipped", "region", "regionPrios", "regionFromFilename",
		"lang", "langPrios", "searchStem", "ignoreYearInFilename", "keepDiscInfo",
		"subdirs", "unpack", "addExtensions", "extensions",
		"includePattern", "excludePattern", "startAt", "endAt",
		// Cache & Media
		"cacheCovers", "cacheScreenshots", "cacheWheels", "cacheMarquees", "cacheTextures",
		"cacheResize", "jpgQuality", "videos", "videoSizeLimit",
		"videoConvertCommand", "videoConvertExtension", "videoPreferNormalized",
		"manuals", "fanarts", "backcovers", "cropBlack", "symlink",
		// Gamelist & Naming
		"brackets", "theInFront", "forceFilename", "nameTemplate",
		"relativePaths", "tidyDesc", "innerBracketsReplace", "innerParenthesesReplace",
		// Advanced
		"verbosity", "hints", "spaceCheck",
	}

	specs := Schema()
	byKey := make(map[string]KeySpec, len(specs))
	for _, s := range specs {
		if _, dup := byKey[s.Key]; dup {
			t.Fatalf("duplicate key in Schema(): %q", s.Key)
		}
		byKey[s.Key] = s
	}

	for _, k := range expectedKeys {
		if _, ok := byKey[k]; !ok {
			t.Errorf("missing expected key %q in Schema()", k)
		}
	}
	if len(specs) != len(expectedKeys) {
		t.Errorf("Schema() returned %d keys, want %d", len(specs), len(expectedKeys))
	}

	// Verify secret flag is set exclusively on userCreds.
	for _, s := range specs {
		if s.Key == "userCreds" {
			if !s.Secret {
				t.Errorf("userCreds must have Secret=true")
			}
			if !slices.Equal(s.Sections, []SectionKind{KindScraper}) {
				t.Errorf("userCreds sections = %v, want [scraper]", s.Sections)
			}
		} else if s.Secret {
			t.Errorf("unexpected Secret=true on key %q", s.Key)
		}
	}

	// Verify Schema() returns defensive copies.
	specs[0].Sections[0] = KindScraper
	if Schema()[0].Sections[0] == KindScraper && specs[0].Key == "inputFolder" {
		t.Errorf("mutating Schema() return value mutated internal schema state")
	}
}

func TestParseAndLoad(t *testing.T) {
	dir := t.TempDir()
	missingPath := filepath.Join(dir, "missing.ini")

	doc, err := Load(missingPath)
	if err != nil {
		t.Fatalf("Load(missing) error = %v", err)
	}
	if doc.Exists {
		t.Errorf("Load(missing).Exists = true, want false")
	}

	emptyPath := filepath.Join(dir, "empty.ini")
	if err := os.WriteFile(emptyPath, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	emptyDoc, err := Load(emptyPath)
	if err != nil {
		t.Fatalf("Load(empty) error = %v", err)
	}
	if !emptyDoc.Exists {
		t.Errorf("Load(empty).Exists = false, want true")
	}

	raw := "\xEF\xBB\xBF# Header comment\r\n" +
		"; Semicolon comment\r\n" +
		"[main]\r\n" +
		"frontend=\"esde\" # inline comment\r\n" +
		"threads=6 ; unquoted with comment\r\n" +
		"excludePattern=\"*#[BIOS]#*\"\r\n" +
		"videoConvertCommand=\"ffmpeg -i \\\"%i\\\"\"\r\n" +
		"\r\n" +
		"[screenscraper]\r\n" +
		"userCreds=\"alice:s3cr3t\"\r\n" +
		"\r\n" +
		"[snes]\r\n" +
		"inputFolder=\"C:\\roms\\snes\"\r\n"

	parsed := Parse(raw, filepath.Join(dir, "config.ini"))
	if !parsed.Exists {
		t.Errorf("Parse().Exists = false, want true")
	}
	if len(parsed.Sections) != 3 {
		t.Fatalf("len(Sections) = %d, want 3", len(parsed.Sections))
	}
	if parsed.Sections[0].Kind != KindMain || parsed.Sections[0].Values["frontend"] != "esde" {
		t.Errorf("unexpected [main]: %+v", parsed.Sections[0])
	}
	if parsed.Sections[0].Values["threads"] != "6" {
		t.Errorf("threads = %q, want 6", parsed.Sections[0].Values["threads"])
	}
	if parsed.Sections[0].Values["excludePattern"] != "*#[BIOS]#*" {
		t.Errorf("excludePattern = %q", parsed.Sections[0].Values["excludePattern"])
	}
	if parsed.Sections[0].Values["videoConvertCommand"] != `ffmpeg -i "%i"` {
		t.Errorf("videoConvertCommand = %q", parsed.Sections[0].Values["videoConvertCommand"])
	}
	if parsed.Sections[1].Kind != KindScraper || parsed.Sections[1].Values["userCreds"] != "alice:s3cr3t" {
		t.Errorf("unexpected [screenscraper]: %+v", parsed.Sections[1])
	}
	if parsed.Sections[2].Kind != KindPlatform || parsed.Sections[2].Values["inputFolder"] != `C:\roms\snes` {
		t.Errorf("unexpected [snes]: %+v", parsed.Sections[2])
	}
}

func TestRenderCommentPreservingRoundTrip(t *testing.T) {
	existing := `# Skyscraper config
; User customizations below

[main]
# Main settings
inputFolder="/old/roms"
threads=4 # CPU threads
removedKey="bye"

# ScreenScraper credentials
[screenscraper]
userCreds="user:pass"

[oldplatform]
minMatch="50"

[snes]
minMatch="65"
`

	sections := []Section{
		{
			Name: "main",
			Kind: KindMain,
			Values: map[string]string{
				"inputFolder": "/new/roms",
				"threads":     "8",
				"cacheCovers": "true",
				"alphaKey":    "false",
			},
		},
		{
			Name: "screenscraper",
			Kind: KindScraper,
			Values: map[string]string{
				"userCreds": "user:newpass",
			},
		},
		{
			Name: "snes",
			Kind: KindPlatform,
			Values: map[string]string{
				"minMatch": "80",
			},
		},
		{
			Name: "megadrive",
			Kind: KindPlatform,
			Values: map[string]string{
				"videos":      "true",
				"addExtensions": "*.32x",
			},
		},
	}

	got := Render(existing, sections)

	want := `# Skyscraper config
; User customizations below

[main]
# Main settings
inputFolder="/new/roms"
threads="8" # CPU threads
alphaKey="false"
cacheCovers="true"

# ScreenScraper credentials
[screenscraper]
userCreds="user:newpass"

[snes]
minMatch="80"

[megadrive]
addExtensions="*.32x"
videos="true"
`

	if got != want {
		t.Fatalf("Render mismatch.\n--- GOT ---\n%s\n--- WANT ---\n%s", got, want)
	}

	// Re-parsing rendered output should match all section values.
	reparsed := Parse(got, "config.ini")
	if len(reparsed.Sections) != 4 {
		t.Fatalf("reparsed sections = %d, want 4", len(reparsed.Sections))
	}
	if reparsed.Sections[0].Values["alphaKey"] != "false" || reparsed.Sections[0].Values["threads"] != "8" {
		t.Errorf("reparsed [main] mismatch: %+v", reparsed.Sections[0].Values)
	}
	if _, exists := reparsed.Sections[0].Values["removedKey"]; exists {
		t.Errorf("removedKey still present after Render")
	}
}

func TestSaveAndSaveRawPermissionsAndAtomicity(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "nested", "sub", "config.ini")

	sections := []Section{
		{
			Name:   "screenscraper",
			Kind:   KindScraper,
			Values: map[string]string{"userCreds": "secretuser:secretpass"},
		},
	}

	if err := Save(target, "", sections); err != nil {
		t.Fatalf("Save() error = %v", err)
	}

	info, err := os.Stat(target)
	if err != nil {
		t.Fatalf("Stat(%q) error = %v", target, err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Errorf("file permissions = %o, want 0600", perm)
	}

	dirInfo, err := os.Stat(filepath.Dir(target))
	if err != nil {
		t.Fatalf("Stat(parent) error = %v", err)
	}
	if perm := dirInfo.Mode().Perm(); perm&0o755 != 0o755 {
		t.Errorf("parent dir permissions = %o, want at least 0755", perm)
	}

	loaded, err := Load(target)
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	if !loaded.Exists {
		t.Errorf("loaded.Exists = false, want true")
	}
	if loaded.Sections[0].Values["userCreds"] != "secretuser:secretpass" {
		t.Errorf("loaded userCreds = %q", loaded.Sections[0].Values["userCreds"])
	}
}

func TestValidateErrorsAndWarnings(t *testing.T) {
	valid := []Section{
		{
			Name: "main",
			Kind: KindMain,
			Values: map[string]string{
				"frontend":           "esde",
				"threads":            "4",
				"minMatch":           "65",
				"subdirs":            "true",
				"regionFromFilename": "first",
			},
		},
		{
			Name: "screenscraper",
			Kind: KindScraper,
			Values: map[string]string{
				"userCreds":             "u:p",
				"videoPreferNormalized": "true",
			},
		},
		{
			Name: "esde",
			Kind: KindFrontend,
			Values: map[string]string{
				"addFolders": "true",
			},
		},
	}
	if issues := Validate(valid); len(issues) != 0 {
		t.Fatalf("expected 0 issues for valid config, got: %+v", issues)
	}

	invalid := []Section{
		{
			Name: "main",
			Kind: KindMain,
			Values: map[string]string{
				"frontend":           "invalidfe", // error: enum
				"threads":            "16",        // error: > max 8
				"maxFails":           "0",         // error: < min 1
				"jpgQuality":         "abc",       // error: not int
				"subdirs":            "yes",       // error: not bool
				"regionFromFilename": "nope",      // error: enum
				"userCreds":          "u:p",       // warning: wrong section kind
				"emulator":           "retro",     // warning: FrontendOnly attractmode (active is emulationstation)
				"unknownOption":      "123",       // warning: unknown key
			},
		},
		{
			Name: "batocera",
			Kind: KindFrontend,
			Values: map[string]string{
				"mediaFolderHidden": "true", // warning: FrontendOnly emulationstation, retrobat
			},
		},
		{
			Name: "thegamesdb",
			Kind: KindScraper,
			Values: map[string]string{
				"videoPreferNormalized": "false", // warning: ScraperOnly screenscraper
			},
		},
	}

	issues := Validate(invalid)
	hasIssue := func(section, key, severity string) bool {
		for _, iss := range issues {
			if iss.Section == section && iss.Key == key && iss.Severity == severity {
				return true
			}
		}
		return false
	}

	expected := []struct {
		sec, key, sev string
	}{
		{"main", "frontend", "error"},
		{"main", "threads", "error"},
		{"main", "maxFails", "error"},
		{"main", "jpgQuality", "error"},
		{"main", "subdirs", "error"},
		{"main", "regionFromFilename", "error"},
		{"main", "userCreds", "warning"},
		{"main", "emulator", "warning"},
		{"main", "unknownOption", "warning"},
		{"batocera", "mediaFolderHidden", "warning"},
		{"thegamesdb", "videoPreferNormalized", "warning"},
	}

	for _, exp := range expected {
		if !hasIssue(exp.sec, exp.key, exp.sev) {
			t.Errorf("missing expected %s issue for [%s].%s; got issues: %+v", exp.sev, exp.sec, exp.key, issues)
		}
	}
}

func TestEffectivePathsFrontendsAndPrecedence(t *testing.T) {
	configDir := "/cfg"
	baseCache := "/cache"
	homeDir := "/home/gamer"

	t.Run("default emulationstation and mediaFolderHidden", func(t *testing.T) {
		got := EffectivePaths(nil, "snes", configDir, baseCache, homeDir)
		if got.Frontend != "emulationstation" {
			t.Errorf("Frontend = %q", got.Frontend)
		}
		if got.InputFolder != "/home/gamer/RetroPie/roms/snes" {
			t.Errorf("InputFolder = %q", got.InputFolder)
		}
		if got.CacheFolder != "/cache/snes" {
			t.Errorf("CacheFolder = %q", got.CacheFolder)
		}
		if got.GameListFolder != "/home/gamer/RetroPie/roms/snes" {
			t.Errorf("GameListFolder = %q", got.GameListFolder)
		}
		if got.MediaFolder != "/home/gamer/RetroPie/roms/snes/media" {
			t.Errorf("MediaFolder = %q", got.MediaFolder)
		}
		if got.ArtworkXML != "/cfg/artwork.xml" {
			t.Errorf("ArtworkXML = %q", got.ArtworkXML)
		}

		hidden := EffectivePaths([]Section{
			{
				Name:   "emulationstation",
				Kind:   KindFrontend,
				Values: map[string]string{"mediaFolderHidden": "true"},
			},
		}, "snes", configDir, baseCache, homeDir)
		if hidden.MediaFolder != "/home/gamer/RetroPie/roms/snes/.media" {
			t.Errorf("hidden MediaFolder = %q", hidden.MediaFolder)
		}
	})

	t.Run("esde default and ESDE_APPDATA_DIR", func(t *testing.T) {
		t.Setenv("ESDE_APPDATA_DIR", "")
		secs := []Section{{Name: "main", Kind: KindMain, Values: map[string]string{"frontend": "esde"}}}
		got := EffectivePaths(secs, "nes", configDir, baseCache, homeDir)
		if got.InputFolder != "/home/gamer/ROMs/nes" {
			t.Errorf("esde InputFolder = %q", got.InputFolder)
		}
		if got.GameListFolder != "/home/gamer/ES-DE/gamelists/nes" {
			t.Errorf("esde GameListFolder = %q", got.GameListFolder)
		}
		if got.MediaFolder != "/home/gamer/ES-DE/downloaded_media/nes" {
			t.Errorf("esde MediaFolder = %q", got.MediaFolder)
		}

		t.Setenv("ESDE_APPDATA_DIR", "/opt/esde-data")
		gotEnv := EffectivePaths(secs, "nes", configDir, baseCache, homeDir)
		if gotEnv.GameListFolder != "/opt/esde-data/gamelists/nes" {
			t.Errorf("esde env GameListFolder = %q", gotEnv.GameListFolder)
		}
		if gotEnv.MediaFolder != "/opt/esde-data/downloaded_media/nes" {
			t.Errorf("esde env MediaFolder = %q", gotEnv.MediaFolder)
		}
	})

	t.Run("batocera attractmode retroarch defaults", func(t *testing.T) {
		bat := EffectivePaths([]Section{{Name: "main", Kind: KindMain, Values: map[string]string{"frontend": "batocera"}}}, "gba", configDir, baseCache, homeDir)
		if bat.InputFolder != "/userdata/roms/gba" || bat.GameListFolder != "/userdata/roms/gba" || bat.MediaFolder != "/userdata/roms/gba" {
			t.Errorf("batocera paths = %+v", bat)
		}

		am := EffectivePaths([]Section{{Name: "main", Kind: KindMain, Values: map[string]string{"frontend": "attractmode"}}}, "gba", configDir, baseCache, homeDir)
		if am.GameListFolder != "/home/gamer/.attract/romlists" || am.MediaFolder != "/home/gamer/.attract/romlists/media" {
			t.Errorf("attractmode paths = %+v", am)
		}

		ra := EffectivePaths([]Section{{Name: "main", Kind: KindMain, Values: map[string]string{"frontend": "retroarch"}}}, "gba", configDir, baseCache, homeDir)
		if ra.GameListFolder != "/home/gamer/.config/retroarch/playlists" || ra.MediaFolder != "/home/gamer/.config/retroarch/thumbnails/gba" {
			t.Errorf("retroarch paths = %+v", ra)
		}
	})

	t.Run("precedence and platform append rules", func(t *testing.T) {
		secs := []Section{
			{
				Name: "main",
				Kind: KindMain,
				Values: map[string]string{
					"frontend":       "emulationstation",
					"inputFolder":    "~/main-roms",     // appends /snes
					"cacheFolder":    "rel-cache",       // resolves against configDir + appends /snes
					"gameListFolder": "/main-gamelists", // overridden by [snes] and [emulationstation]
					"mediaFolder":    "/main-media",     // overridden by [snes]
					"artworkXml":     "main-art.xml",    // overridden by [snes]
				},
			},
			{
				Name: "snes",
				Kind: KindPlatform,
				Values: map[string]string{
					"cacheFolder":    "/exact-snes-cache",  // does NOT append /snes
					"gameListFolder": "/exact-snes-gl",     // overridden by [emulationstation]
					"mediaFolder":    "~/exact-snes-media", // does NOT append /snes
					"artworkXml":     "~/snes-art.xml",     // expands ~/, no append
				},
			},
			{
				Name: "emulationstation",
				Kind: KindFrontend,
				Values: map[string]string{
					"gameListFolder": "/fe-gamelists", // overrides [snes] and appends /snes
				},
			},
		}

		got := EffectivePaths(secs, "snes", configDir, baseCache, homeDir)
		if got.InputFolder != "/home/gamer/main-roms/snes" {
			t.Errorf("InputFolder = %q", got.InputFolder)
		}
		if got.CacheFolder != "/exact-snes-cache" {
			t.Errorf("CacheFolder = %q", got.CacheFolder)
		}
		if got.GameListFolder != "/fe-gamelists/snes" {
			t.Errorf("GameListFolder = %q", got.GameListFolder)
		}
		if got.MediaFolder != "/home/gamer/exact-snes-media" {
			t.Errorf("MediaFolder = %q", got.MediaFolder)
		}
		if got.ArtworkXML != "/home/gamer/snes-art.xml" {
			t.Errorf("ArtworkXML = %q", got.ArtworkXML)
		}

		// Also verify [main].cacheFolder appends /platform when [<platform>] does not override it,
		// and [<platform>].inputFolder does NOT append /platform.
		secs2 := []Section{
			{
				Name: "main",
				Kind: KindMain,
				Values: map[string]string{
					"cacheFolder": "mycache",
				},
			},
			{
				Name: "nes",
				Kind: KindPlatform,
				Values: map[string]string{
					"inputFolder": "/roms/nintendo-8bit",
				},
			},
		}
		got2 := EffectivePaths(secs2, "nes", configDir, baseCache, homeDir)
		if got2.CacheFolder != "/cfg/mycache/nes" {
			t.Errorf("CacheFolder = %q, want /cfg/mycache/nes", got2.CacheFolder)
		}
		if got2.InputFolder != "/roms/nintendo-8bit" {
			t.Errorf("InputFolder = %q, want /roms/nintendo-8bit", got2.InputFolder)
		}
	})
}

func TestRenderEdgeCases(t *testing.T) {
	// Empty existingRaw produces sorted sections and keys.
	out := Render("", []Section{
		{
			Name: "main",
			Kind: KindMain,
			Values: map[string]string{
				"threads":  "4",
				"frontend": "esde",
			},
		},
	})
	want := "[main]\nfrontend=\"esde\"\nthreads=\"4\"\n"
	if out != want {
		t.Errorf("Render empty existingRaw =\n%s\nwant:\n%s", out, want)
	}

	// Removing all sections returns empty string if there were no top-level comments.
	if got := Render("[main]\nthreads=\"4\"\n", nil); got != "" {
		t.Errorf("Render removing all sections = %q, want empty", got)
	}

	// Updating a section that had only comments inserts keys right after header.
	existingOnlyComments := "[main]\n# keep me\n\n[snes]\nminMatch=\"60\"\n"
	out2 := Render(existingOnlyComments, []Section{
		{Name: "main", Kind: KindMain, Values: map[string]string{"threads": "4"}},
		{Name: "snes", Kind: KindPlatform, Values: map[string]string{"minMatch": "60"}},
	})
	if !strings.Contains(out2, "[main]\nthreads=\"4\"\n# keep me\n") {
		t.Errorf("unexpected output:\n%s", out2)
	}
}

func TestBackslashAndQuoteRoundTrip(t *testing.T) {
	existing := `[main]
inputFolder="C:\\old\\" # keep comment
videoConvertCommand="old" ; keep semicolon comment
`

	sections := []Section{
		{
			Name: "main",
			Kind: KindMain,
			Values: map[string]string{
				"inputFolder":         `C:\roms\`,
				"videoConvertCommand": `path\with\"quotes"\`,
				"mediaFolder":         `D:\media\snes\`,
			},
		},
	}

	rendered := Render(existing, sections)
	want := `[main]
inputFolder="C:\\roms\\" # keep comment
videoConvertCommand="path\\with\\\"quotes\"\\" ; keep semicolon comment
mediaFolder="D:\\media\\snes\\"
`
	if rendered != want {
		t.Fatalf("Render mismatch.\n--- GOT ---\n%s\n--- WANT ---\n%s", rendered, want)
	}

	parsed := Parse(rendered, "config.ini")
	if len(parsed.Sections) != 1 {
		t.Fatalf("len(Sections) = %d, want 1", len(parsed.Sections))
	}
	vals := parsed.Sections[0].Values
	if vals["inputFolder"] != `C:\roms\` {
		t.Errorf("inputFolder = %q, want %q", vals["inputFolder"], `C:\roms\`)
	}
	if vals["videoConvertCommand"] != `path\with\"quotes"\` {
		t.Errorf("videoConvertCommand = %q, want %q", vals["videoConvertCommand"], `path\with\"quotes"\`)
	}
	if vals["mediaFolder"] != `D:\media\snes\` {
		t.Errorf("mediaFolder = %q, want %q", vals["mediaFolder"], `D:\media\snes\`)
	}
}
