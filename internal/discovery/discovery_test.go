package discovery

import (
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"testing"

	"github.com/bobbyrc/merdeka/internal/cache"
	"github.com/bobbyrc/merdeka/internal/skyscraper"
)

func loadTestPlatforms(t *testing.T) []skyscraper.Platform {
	t.Helper()
	platforms, err := skyscraper.LoadPlatforms("")
	if err != nil {
		t.Fatalf("LoadPlatforms() error = %v", err)
	}
	return platforms
}

func mustMkdir(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatalf("MkdirAll(%s) error = %v", path, err)
	}
}

func mustWriteFile(t *testing.T, path, content string) {
	t.Helper()
	mustMkdir(t, filepath.Dir(path))
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("WriteFile(%s) error = %v", path, err)
	}
}

func TestListDrives(t *testing.T) {
	t.Run("ListDrives does not panic", func(t *testing.T) {
		drives := ListDrives()
		if drives == nil {
			t.Fatalf("ListDrives() returned nil slice, want non-nil")
		}
	})

	t.Run("darwin volume filtering and sorting", func(t *testing.T) {
		volDir := t.TempDir()
		mustMkdir(t, filepath.Join(volDir, "MIYOO"))
		mustMkdir(t, filepath.Join(volDir, "anbernic"))
		mustMkdir(t, filepath.Join(volDir, ".hidden"))
		mustMkdir(t, filepath.Join(volDir, "Recovery"))
		mustMkdir(t, filepath.Join(volDir, "Preboot"))
		mustMkdir(t, filepath.Join(volDir, "VM"))
		mustMkdir(t, filepath.Join(volDir, "Time Machine Backups"))
		mustMkdir(t, filepath.Join(volDir, "Backups.timemachine"))
		mustWriteFile(t, filepath.Join(volDir, "not-a-dir"), "x")

		if runtime.GOOS != "windows" {
			if err := os.Symlink("/", filepath.Join(volDir, "Macintosh HD")); err != nil {
				t.Fatalf("Symlink() error = %v", err)
			}
		}

		got := listDarwinDrives(volDir)
		want := []DriveInfo{
			{Name: "anbernic", Path: filepath.Join(volDir, "anbernic")},
			{Name: "MIYOO", Path: filepath.Join(volDir, "MIYOO")},
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("listDarwinDrives() = %+v, want %+v", got, want)
		}
	})

	t.Run("darwin missing directory returns empty slice", func(t *testing.T) {
		got := listDarwinDrives(filepath.Join(t.TempDir(), "does-not-exist"))
		if len(got) != 0 {
			t.Fatalf("expected empty slice, got %+v", got)
		}
	})

	t.Run("linux mount roots deduplication and hidden skip", func(t *testing.T) {
		base := t.TempDir()
		root1 := filepath.Join(base, "media", "alice")
		root2 := filepath.Join(base, "mnt")

		mustMkdir(t, filepath.Join(root1, "SDCARD"))
		mustMkdir(t, filepath.Join(root1, ".Spotlight-V100"))
		mustMkdir(t, filepath.Join(root2, "USB"))

		got := listLinuxDrives([]string{root1, root1, filepath.Join(base, "missing"), root2})
		want := []DriveInfo{
			{Name: "SDCARD", Path: filepath.Join(root1, "SDCARD")},
			{Name: "USB", Path: filepath.Join(root2, "USB")},
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("listLinuxDrives() = %+v, want %+v", got, want)
		}
	})
}

func TestListLayouts(t *testing.T) {
	layouts := ListLayouts()
	wantIDs := []string{
		"auto",
		"batocera",
		"esde",
		"emulationstation",
		"retrobat",
		"onion",
		"garlic",
		"muos",
		"retroarch",
		"pegasus",
		"attractmode",
	}
	if len(layouts) != len(wantIDs) {
		t.Fatalf("len(ListLayouts()) = %d, want %d", len(layouts), len(wantIDs))
	}
	for i, wantID := range wantIDs {
		if layouts[i].ID != wantID {
			t.Fatalf("layouts[%d].ID = %q, want %q", i, layouts[i].ID, wantID)
		}
	}

	expectedFrontends := map[string]string{
		"auto":             "",
		"batocera":         "batocera",
		"esde":             "esde",
		"emulationstation": "emulationstation",
		"retrobat":         "retrobat",
		"onion":            "emulationstation",
		"garlic":           "emulationstation",
		"muos":             "emulationstation",
		"retroarch":        "retroarch",
		"pegasus":          "pegasus",
		"attractmode":      "attractmode",
	}
	for _, l := range layouts {
		if l.SkyscraperFrontend != expectedFrontends[l.ID] {
			t.Fatalf("layout %q SkyscraperFrontend = %q, want %q", l.ID, l.SkyscraperFrontend, expectedFrontends[l.ID])
		}
	}
}

func TestMapFolderToPlatform(t *testing.T) {
	platforms := loadTestPlatforms(t)

	cases := []struct {
		folder string
		wantID string
		wantOK bool
	}{
		// Exact IDs (case-insensitive)
		{"nes", "nes", true},
		{"SNES", "snes", true},
		{"PSX", "psx", true},
		{"n64dd", "n64dd", true},
		{"neogeocd", "neogeocd", true},
		{"pcenginecd", "pcenginecd", true},
		{"tg-cd", "pcenginecd", true},
		{"tgcd", "pcenginecd", true},
		{"pce-cd", "pcenginecd", true},
		{"turbografx-cd", "pcenginecd", true},
		{"tg16", "pcengine", true},
		{"sega-cd", "segacd", true},
		{"mega-cd", "segacd", true},
		{"pc-fx", "pcfx", true},

		// Nintendo aliases
		{"FC", "nes", true},
		{"famicom", "nes", true},
		{"FDS", "fds", true},
		{"SFC", "snes", true},
		{"superfamicom", "snes", true},
		{"snesmsu1", "snes", true},
		{"sgb", "gb", true},
		{"ds", "nds", true},
		{"n3ds", "3ds", true},
		{"ngc", "gc", true},
		{"gamecube", "gc", true},
		{"vb", "virtualboy", true},
		{"gw", "gameandwatch", true},
		{"poke", "pokemini", true},

		// Sega aliases
		{"MD", "megadrive", true},
		{"genesis", "megadrive", true},
		{"gen", "megadrive", true},
		{"ms", "mastersystem", true},
		{"sms", "mastersystem", true},
		{"gg", "gamegear", true},
		{"scd", "segacd", true},
		{"megacd", "segacd", true},
		{"32x", "sega32x", true},
		{"thirtytwox", "sega32x", true},
		{"dc", "dreamcast", true},
		{"sg1000", "sg-1000", true},

		// Sony aliases
		{"PS", "psx", true},
		{"ps1", "psx", true},
		{"playstation", "psx", true},
		{"pspminis", "psp", true},
		{"vita", "psvita", true},

		// Arcade / SNK / NEC / Atari / Others
		{"mame2003", "arcade", true},
		{"mame2003plus", "arcade", true},
		{"mame2010", "arcade", true},
		{"fbneo", "fba", true},
		{"fbalpha", "fba", true},
		{"cps1", "fba", true},
		{"cps2", "fba", true},
		{"cps3", "fba", true},
		{"neogeo", "neogeo", true},
		{"pce", "pcengine", true},
		{"tg16", "pcengine", true},
		{"supergrafx", "pcengine", true},
		{"pcecd", "pcenginecd", true},
		{"tgcd", "pcenginecd", true},
		{"ws", "wonderswan", true},
		{"wsc", "wonderswancolor", true},
		{"a2600", "atari2600", true},
		{"atari", "atari2600", true},
		{"a5200", "atari5200", true},
		{"a7800", "atari7800", true},
		{"lynx", "atarilynx", true},
		{"jaguar", "atarijaguar", true},
		{"colecovision", "coleco", true},
		{"intv", "intellivision", true},
		{"pico", "pico8", true},
		{"pico-8", "pico8", true},
		{"tic", "tic80", true},
		{"tic-80", "tic80", true},
		{"amiga500", "amiga", true},
		{"msx1", "msx", true},
		{"zx", "zxspectrum", true},
		{"zxs", "zxspectrum", true},
		{"dos", "pc", true},
		{"dosbox", "pc", true},
		{"panasonic3do", "3do", true},
		{"odyssey2", "videopac", true},
		{"ports", "ports", true},

		// RetroArchDBName / prefix stripping / aliases
		{"Nintendo - Game Boy Advance", "gba", true},
		{"Nintendo - snes", "snes", true},
		{"Super Nintendo Entertainment System", "snes", true},
		{"Game Boy Advance ROMs", "gba", true},

		// Unmapped
		{"custom_homebrew_xyz", "", false},
		{"   ", "", false},
	}

	for _, tc := range cases {
		gotID, gotOK := MapFolderToPlatform(tc.folder, platforms)
		if gotID != tc.wantID || gotOK != tc.wantOK {
			t.Errorf("MapFolderToPlatform(%q) = (%q, %v), want (%q, %v)",
				tc.folder, gotID, gotOK, tc.wantID, tc.wantOK)
		}
	}

	t.Run("falls back cleanly when target ID absent from platform subset", func(t *testing.T) {
		subset := []skyscraper.Platform{
			{ID: "arcade", Aliases: []string{"mame"}},
			{ID: "neogeo", Aliases: []string{"neo geo"}},
		}
		if id, ok := MapFolderToPlatform("neogeocd", subset); !ok || id != "neogeo" {
			t.Fatalf("MapFolderToPlatform(neogeocd, subset) = (%q, %v), want (neogeo, true)", id, ok)
		}
		if id, ok := MapFolderToPlatform("cps1", subset); !ok || id != "arcade" {
			t.Fatalf("MapFolderToPlatform(cps1, subset) = (%q, %v), want (arcade, true)", id, ok)
		}
		if id, ok := MapFolderToPlatform("nes", subset); ok || id != "" {
			t.Fatalf("MapFolderToPlatform(nes, subset) = (%q, %v), want (\"\", false)", id, ok)
		}
	})
}

func TestScanRoot_Batocera(t *testing.T) {
	platforms := loadTestPlatforms(t)
	root := t.TempDir()

	mustWriteFile(t, filepath.Join(root, "batocera.conf"), "system.hostname=BATOCERA\n")
	mustMkdir(t, filepath.Join(root, "bios"))
	mustMkdir(t, filepath.Join(root, "saves"))
	mustWriteFile(t, filepath.Join(root, "roms", "snes", "Super Mario World.sfc"), "rom")
	mustWriteFile(t, filepath.Join(root, "roms", "snes", "._Super Mario World.sfc"), "appledouble")
	mustWriteFile(t, filepath.Join(root, "roms", "snes", "gamelist.xml"), "<gameList/>")
	mustWriteFile(t, filepath.Join(root, "roms", "snes", "images", "box.png"), "png")
	mustWriteFile(t, filepath.Join(root, "roms", "megadrive", "Sonic.md"), "rom")
	mustWriteFile(t, filepath.Join(root, "roms", "bios", "scph1001.bin"), "bios")

	res, err := ScanRoot(root, platforms, "", "")
	if err != nil {
		t.Fatalf("ScanRoot() error = %v", err)
	}
	if res.DetectedLayout != "batocera" {
		t.Fatalf("DetectedLayout = %q, want batocera", res.DetectedLayout)
	}
	if res.RomsRoot != filepath.Join(root, "roms") {
		t.Fatalf("RomsRoot = %q, want %q", res.RomsRoot, filepath.Join(root, "roms"))
	}
	if res.TotalROMs != 2 || res.MappedCount != 2 || res.UnmappedCount != 0 {
		t.Fatalf("counts = (total=%d, mapped=%d, unmapped=%d), want (2, 2, 0)",
			res.TotalROMs, res.MappedCount, res.UnmappedCount)
	}
	for _, p := range res.Platforms {
		if p.Frontend != "batocera" {
			t.Errorf("%s Frontend = %q, want batocera", p.FolderName, p.Frontend)
		}
		if p.GameListFolder != p.FolderPath || p.MediaFolder != p.FolderPath {
			t.Errorf("%s paths = (gl=%q, media=%q), want %q", p.FolderName, p.GameListFolder, p.MediaFolder, p.FolderPath)
		}
	}
}

func TestScanRoot_ESDE(t *testing.T) {
	platforms := loadTestPlatforms(t)
	root := t.TempDir()

	esdeDir := filepath.Join(root, "ES-DE")
	mustMkdir(t, filepath.Join(esdeDir, "gamelists"))
	mustMkdir(t, filepath.Join(esdeDir, "downloaded_media"))
	mustWriteFile(t, filepath.Join(root, "ROMs", "gba", "Metroid Fusion.gba"), "rom")
	mustWriteFile(t, filepath.Join(root, "ROMs", "psx", "MultiDisc", "FF7.chd"), "chd")
	// Depth 3 should be ignored
	mustWriteFile(t, filepath.Join(root, "ROMs", "psx", "MultiDisc", "extra", "too_deep.chd"), "chd")
	// ES-DE system folders whose names differ from Skyscraper platform IDs
	mustWriteFile(t, filepath.Join(root, "ROMs", "n3ds", "Link Between Worlds.3ds"), "rom")
	mustWriteFile(t, filepath.Join(root, "ROMs", "tg-cd", "Rondo of Blood.chd"), "rom")
	mustWriteFile(t, filepath.Join(root, "ROMs", "tg16", "Bonk.pce"), "rom")
	mustWriteFile(t, filepath.Join(root, "ROMs", "genesis", "Sonic.md"), "rom")

	// Scan from parent root
	res, err := ScanRoot(root, platforms, "", "")
	if err != nil {
		t.Fatalf("ScanRoot(root) error = %v", err)
	}
	if res.DetectedLayout != "esde" {
		t.Fatalf("DetectedLayout = %q, want esde", res.DetectedLayout)
	}
	if res.TotalROMs != 6 {
		t.Fatalf("TotalROMs = %d, want 6", res.TotalROMs)
	}

	wantPlatformIDs := map[string]string{
		"gba":     "gba",
		"psx":     "psx",
		"n3ds":    "3ds",
		"tg-cd":   "pcenginecd",
		"tg16":    "pcengine",
		"genesis": "megadrive",
	}
	for _, p := range res.Platforms {
		if p.Frontend != "esde" {
			t.Errorf("%s Frontend = %q, want esde", p.FolderName, p.Frontend)
		}
		if wantID, ok := wantPlatformIDs[p.FolderName]; ok && p.PlatformID != wantID {
			t.Errorf("%s PlatformID = %q, want %q", p.FolderName, p.PlatformID, wantID)
		}
		// ES-DE requires gamelists/<folderName> and downloaded_media/<folderName>
		// even when Skyscraper's internal PlatformID differs.
		wantGL := filepath.Join(esdeDir, "gamelists", p.FolderName)
		wantMedia := filepath.Join(esdeDir, "downloaded_media", p.FolderName)
		if p.GameListFolder != wantGL || p.MediaFolder != wantMedia {
			t.Errorf("%s ES-DE paths = (%q, %q), want (%q, %q)", p.FolderName, p.GameListFolder, p.MediaFolder, wantGL, wantMedia)
		}
	}

	// Scan directly on ROMs/ should check parent for ES-DE/
	resDirect, err := ScanRoot(filepath.Join(root, "ROMs"), platforms, "", "")
	if err != nil {
		t.Fatalf("ScanRoot(ROMs) error = %v", err)
	}
	if resDirect.DetectedLayout != "esde" {
		t.Fatalf("ScanRoot(ROMs) DetectedLayout = %q, want esde", resDirect.DetectedLayout)
	}
}

func TestScanRoot_OnionOS(t *testing.T) {
	platforms := loadTestPlatforms(t)
	root := t.TempDir()

	// Create OnionOS structure: Roms/{FC,SFC,MD,PS} + Imgs inside FC (without .tmp_update to test folder+Imgs detection)
	mustWriteFile(t, filepath.Join(root, "Roms", "FC", "Mario.nes"), "rom")
	mustWriteFile(t, filepath.Join(root, "Roms", "FC", "Imgs", "Mario.png"), "img")
	mustWriteFile(t, filepath.Join(root, "Roms", "FC", ".media", "covers", "Mario.png"), "img")
	mustWriteFile(t, filepath.Join(root, "Roms", "FC", "miyoogamelist.xml"), "<gameList/>")
	mustWriteFile(t, filepath.Join(root, "Roms", "SFC", "Chrono Trigger.sfc"), "rom")
	mustWriteFile(t, filepath.Join(root, "Roms", "MD", "Streets of Rage.md"), "rom")
	mustWriteFile(t, filepath.Join(root, "Roms", "PS", "Castlevania.chd"), "rom")
	mustWriteFile(t, filepath.Join(root, "Roms", "PS", "._Castlevania.chd"), "appledouble")

	res, err := ScanRoot(root, platforms, "", "")
	if err != nil {
		t.Fatalf("ScanRoot() error = %v", err)
	}
	if res.DetectedLayout != "onion" {
		t.Fatalf("DetectedLayout = %q, want onion", res.DetectedLayout)
	}
	if res.TotalROMs != 4 || res.MappedCount != 4 {
		t.Fatalf("TotalROMs=%d MappedCount=%d, want 4/4", res.TotalROMs, res.MappedCount)
	}

	byFolder := make(map[string]DetectedPlatform)
	for _, p := range res.Platforms {
		byFolder[p.FolderName] = p
	}

	wantMap := map[string]string{
		"FC":  "nes",
		"SFC": "snes",
		"MD":  "megadrive",
		"PS":  "psx",
	}
	for folder, wantID := range wantMap {
		p, ok := byFolder[folder]
		if !ok {
			t.Fatalf("missing folder %q", folder)
		}
		if p.PlatformID != wantID || !p.Mapped {
			t.Errorf("folder %q mapped to (%q, %v), want (%q, true)", folder, p.PlatformID, p.Mapped, wantID)
		}
		if p.Frontend != "emulationstation" {
			t.Errorf("folder %q Frontend = %q, want emulationstation", folder, p.Frontend)
		}
		if p.MediaFolder != filepath.Join(p.FolderPath, ".media") {
			t.Errorf("folder %q MediaFolder = %q, want %q", folder, p.MediaFolder, filepath.Join(p.FolderPath, ".media"))
		}
		if p.PostCopyImgsDir != filepath.Join(p.FolderPath, "Imgs") {
			t.Errorf("folder %q PostCopyImgsDir = %q, want %q", folder, p.PostCopyImgsDir, filepath.Join(p.FolderPath, "Imgs"))
		}
		if p.ROMCount != 1 {
			t.Errorf("folder %q ROMCount = %d, want 1", folder, p.ROMCount)
		}
	}
}

func TestScanRoot_GarlicOS(t *testing.T) {
	platforms := loadTestPlatforms(t)
	root := t.TempDir()

	mustMkdir(t, filepath.Join(root, "CFW", "config"))
	mustWriteFile(t, filepath.Join(root, "Roms", "FC", "Contra.nes"), "rom")
	mustWriteFile(t, filepath.Join(root, "Roms", "SFC", "Zelda.sfc"), "rom")
	mustWriteFile(t, filepath.Join(root, "Roms", "MD", "Gunstar.md"), "rom")

	res, err := ScanRoot(root, platforms, "", "")
	if err != nil {
		t.Fatalf("ScanRoot() error = %v", err)
	}
	if res.DetectedLayout != "garlic" {
		t.Fatalf("DetectedLayout = %q, want garlic", res.DetectedLayout)
	}
	for _, p := range res.Platforms {
		if p.PostCopyImgsDir != filepath.Join(p.FolderPath, "Imgs") {
			t.Errorf("PostCopyImgsDir = %q, want %q", p.PostCopyImgsDir, filepath.Join(p.FolderPath, "Imgs"))
		}
	}
}

func TestScanRoot_RetroPie(t *testing.T) {
	platforms := loadTestPlatforms(t)
	root := t.TempDir()

	mustWriteFile(t, filepath.Join(root, "RetroPie", "roms", "nes", "Zelda.nes"), "rom")
	mustWriteFile(t, filepath.Join(root, "RetroPie", "roms", "arcade", "pacman.zip"), "zip")

	res, err := ScanRoot(root, platforms, "", "")
	if err != nil {
		t.Fatalf("ScanRoot() error = %v", err)
	}
	if res.RomsRoot != filepath.Join(root, "RetroPie", "roms") {
		t.Fatalf("RomsRoot = %q, want %q", res.RomsRoot, filepath.Join(root, "RetroPie", "roms"))
	}
	if res.DetectedLayout != "emulationstation" {
		t.Fatalf("DetectedLayout = %q, want emulationstation", res.DetectedLayout)
	}
	if res.TotalROMs != 2 {
		t.Fatalf("TotalROMs = %d, want 2", res.TotalROMs)
	}
	for _, p := range res.Platforms {
		if p.MediaFolder != filepath.Join(p.FolderPath, "media") {
			t.Errorf("MediaFolder = %q, want %q", p.MediaFolder, filepath.Join(p.FolderPath, "media"))
		}
		if p.PostCopyImgsDir != "" {
			t.Errorf("PostCopyImgsDir = %q, want empty", p.PostCopyImgsDir)
		}
	}
}

func TestScanRoot_MuOS(t *testing.T) {
	platforms := loadTestPlatforms(t)
	root := t.TempDir()

	mustMkdir(t, filepath.Join(root, "MUOS", "info"))
	mustWriteFile(t, filepath.Join(root, "Roms", "gba", "Advance Wars.gba"), "rom")
	mustWriteFile(t, filepath.Join(root, "Roms", "psp", "Lumines.cso"), "cso")

	res, err := ScanRoot(root, platforms, "", "")
	if err != nil {
		t.Fatalf("ScanRoot() error = %v", err)
	}
	if res.DetectedLayout != "muos" {
		t.Fatalf("DetectedLayout = %q, want muos", res.DetectedLayout)
	}
	if res.TotalROMs != 2 || res.MappedCount != 2 {
		t.Fatalf("TotalROMs=%d MappedCount=%d, want 2/2", res.TotalROMs, res.MappedCount)
	}
	for _, p := range res.Platforms {
		if p.Frontend != "emulationstation" {
			t.Errorf("Frontend = %q, want emulationstation", p.Frontend)
		}
	}
}

func TestScanRoot_RetroArchAndPegasusAndOverride(t *testing.T) {
	platforms := loadTestPlatforms(t)

	t.Run("retroarch", func(t *testing.T) {
		root := t.TempDir()
		mustMkdir(t, filepath.Join(root, "playlists"))
		mustMkdir(t, filepath.Join(root, "thumbnails"))
		mustWriteFile(t, filepath.Join(root, "roms", "nes", "Metroid.nes"), "rom")

		res, err := ScanRoot(root, platforms, "", "")
		if err != nil {
			t.Fatalf("ScanRoot() error = %v", err)
		}
		if res.DetectedLayout != "retroarch" {
			t.Fatalf("DetectedLayout = %q, want retroarch", res.DetectedLayout)
		}
		if len(res.Platforms) != 1 {
			t.Fatalf("len(Platforms) = %d, want 1", len(res.Platforms))
		}
		p := res.Platforms[0]
		if p.Frontend != "retroarch" ||
			p.GameListFolder != filepath.Join(root, "playlists") ||
			p.MediaFolder != filepath.Join(root, "thumbnails") {
			t.Fatalf("unexpected retroarch platform paths: %+v", p)
		}
	})

	t.Run("pegasus", func(t *testing.T) {
		root := t.TempDir()
		mustWriteFile(t, filepath.Join(root, "snes", "metadata.pegasus.txt"), "collection: SNES\n")
		mustWriteFile(t, filepath.Join(root, "snes", "EarthBound.sfc"), "rom")

		res, err := ScanRoot(root, platforms, "", "")
		if err != nil {
			t.Fatalf("ScanRoot() error = %v", err)
		}
		if res.DetectedLayout != "pegasus" {
			t.Fatalf("DetectedLayout = %q, want pegasus", res.DetectedLayout)
		}
		if res.TotalROMs != 1 {
			t.Fatalf("TotalROMs = %d, want 1 (metadata.pegasus.txt must be skipped)", res.TotalROMs)
		}
		if res.Platforms[0].Frontend != "pegasus" {
			t.Fatalf("Frontend = %q, want pegasus", res.Platforms[0].Frontend)
		}
	})

	t.Run("layout override and invalid override", func(t *testing.T) {
		root := t.TempDir()
		mustWriteFile(t, filepath.Join(root, "nes", "Mario.nes"), "rom")

		res, err := ScanRoot(root, platforms, "", "retrobat")
		if err != nil {
			t.Fatalf("ScanRoot(override=retrobat) error = %v", err)
		}
		if res.DetectedLayout != "retrobat" {
			t.Fatalf("DetectedLayout = %q, want retrobat", res.DetectedLayout)
		}
		if res.Platforms[0].Frontend != "retrobat" {
			t.Fatalf("Frontend = %q, want retrobat", res.Platforms[0].Frontend)
		}

		if _, err := ScanRoot(root, platforms, "", "nonexistent-preset"); err == nil {
			t.Fatalf("expected error for unknown layoutOverride")
		}
	})
}

func TestScanRoot_ExclusionsCacheAndSorting(t *testing.T) {
	platforms := loadTestPlatforms(t)
	root := t.TempDir()
	cacheBase := t.TempDir()

	// Utility folders to skip
	for _, util := range []string{
		".hidden", "bios", "saves", "states", "screenshots", "images", "media",
		"videos", "manuals", "themes", "bezels", "cheats", "overlays", "shaders",
		"system", "configs", "gamelists", "downloaded_media", "thumbnails",
		"playlists", "cache", "logs", "System Volume Information", "$RECYCLE.BIN",
		"Spotlight-V100", "Trashes",
	} {
		mustWriteFile(t, filepath.Join(root, util, "dummy.bin"), "skip")
	}

	// Mapped non-empty: snes (1 ROM), gb (2 ROMs) -> sorted alphabetically: gb, snes
	mustWriteFile(t, filepath.Join(root, "snes", "Mario.sfc"), "rom")
	mustWriteFile(t, filepath.Join(root, "snes", "._Mario.sfc"), "appledouble")
	mustWriteFile(t, filepath.Join(root, "snes", ".DS_Store"), "ds")
	mustWriteFile(t, filepath.Join(root, "snes", "videos", "Mario.mp4"), "video")
	mustWriteFile(t, filepath.Join(root, "snes", "manuals", "Mario.pdf"), "pdf")
	mustWriteFile(t, filepath.Join(root, "gb", "Tetris.gb"), "rom")
	mustWriteFile(t, filepath.Join(root, "gb", "Pokemon.zip"), "zip")

	// Unmapped non-empty: homebrew_custom (1 valid ROM, non-ROM files excluded)
	mustWriteFile(t, filepath.Join(root, "homebrew_custom", "Demo.bin"), "rom")
	mustWriteFile(t, filepath.Join(root, "homebrew_custom", "readme.txt"), "txt")
	mustWriteFile(t, filepath.Join(root, "homebrew_custom", "save.srm"), "srm")
	mustWriteFile(t, filepath.Join(root, "homebrew_custom", "save.sav"), "sav")
	mustWriteFile(t, filepath.Join(root, "homebrew_custom", "box.png"), "png")
	mustWriteFile(t, filepath.Join(root, "homebrew_custom", "info.xml"), "xml")
	mustWriteFile(t, filepath.Join(root, "homebrew_custom", "._Demo.bin"), "appledouble")

	// Empty folders: nes (mapped), z_unknown (unmapped)
	mustMkdir(t, filepath.Join(root, "nes"))
	mustMkdir(t, filepath.Join(root, "z_unknown"))

	// Write cache db.xml for gb (1 distinct ID) and snes (3 distinct IDs -> capped at ROMCount=1)
	if err := cache.WriteDB(filepath.Join(cacheBase, "gb"), []cache.Resource{
		{ID: "id1", Type: "title", Source: "screenscraper", Value: "Tetris"},
		{ID: "id1", Type: "developer", Source: "screenscraper", Value: "Bullet-Proof"},
	}); err != nil {
		t.Fatalf("WriteDB(gb) error = %v", err)
	}
	if err := cache.WriteDB(filepath.Join(cacheBase, "snes"), []cache.Resource{
		{ID: "s1", Type: "title", Source: "screenscraper", Value: "Mario"},
		{ID: "s2", Type: "title", Source: "screenscraper", Value: "Zelda"},
		{ID: "s3", Type: "title", Source: "screenscraper", Value: "Metroid"},
	}); err != nil {
		t.Fatalf("WriteDB(snes) error = %v", err)
	}
	// Empty nes has 2 cached IDs -> raw distinct IDs preserved when ROMCount == 0
	if err := cache.WriteDB(filepath.Join(cacheBase, "nes"), []cache.Resource{
		{ID: "n1", Type: "title", Source: "screenscraper", Value: "Contra"},
		{ID: "n2", Type: "title", Source: "screenscraper", Value: "Castlevania"},
	}); err != nil {
		t.Fatalf("WriteDB(nes) error = %v", err)
	}

	res, err := ScanRoot(root, platforms, cacheBase, "auto")
	if err != nil {
		t.Fatalf("ScanRoot() error = %v", err)
	}

	if len(res.Platforms) != 5 {
		t.Fatalf("len(Platforms) = %d, want 5: %+v", len(res.Platforms), res.Platforms)
	}

	gotOrder := []string{
		res.Platforms[0].FolderName,
		res.Platforms[1].FolderName,
		res.Platforms[2].FolderName,
		res.Platforms[3].FolderName,
		res.Platforms[4].FolderName,
	}
	wantOrder := []string{"gb", "snes", "homebrew_custom", "nes", "z_unknown"}
	if !reflect.DeepEqual(gotOrder, wantOrder) {
		t.Fatalf("platform sort order = %v, want %v", gotOrder, wantOrder)
	}

	if res.Platforms[0].CachedCount != 1 {
		t.Errorf("gb CachedCount = %d, want 1", res.Platforms[0].CachedCount)
	}
	if res.Platforms[1].CachedCount != 1 {
		t.Errorf("snes CachedCount = %d, want 1 (capped at ROMCount)", res.Platforms[1].CachedCount)
	}
	if res.Platforms[2].ROMCount != 1 || res.Platforms[2].Mapped {
		t.Errorf("homebrew_custom = %+v, want unmapped with ROMCount=1", res.Platforms[2])
	}
	if res.Platforms[3].CachedCount != 2 {
		t.Errorf("nes CachedCount = %d, want 2 (raw distinct IDs when ROMCount=0)", res.Platforms[3].CachedCount)
	}
	if res.MappedCount != 3 || res.UnmappedCount != 2 || res.TotalROMs != 4 {
		t.Fatalf("summary = (mapped=%d, unmapped=%d, total=%d), want (3, 2, 4)",
			res.MappedCount, res.UnmappedCount, res.TotalROMs)
	}
}

func TestScanRoot_Errors(t *testing.T) {
	platforms := loadTestPlatforms(t)

	if _, err := ScanRoot("", platforms, "", ""); err == nil {
		t.Fatalf("expected error for empty selectedPath")
	}
	if _, err := ScanRoot(filepath.Join(t.TempDir(), "missing"), platforms, "", ""); err == nil {
		t.Fatalf("expected error for nonexistent selectedPath")
	}

	filePath := filepath.Join(t.TempDir(), "file.txt")
	mustWriteFile(t, filePath, "not a dir")
	if _, err := ScanRoot(filePath, platforms, "", ""); err == nil {
		t.Fatalf("expected error for non-directory selectedPath")
	}
}
