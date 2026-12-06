package cache

import (
	"crypto/sha1"
	"encoding/hex"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func sha1Hex(data []byte) string {
	sum := sha1.Sum(data)
	return hex.EncodeToString(sum[:])
}

func TestComputeCacheID(t *testing.T) {
	dir := t.TempDir()

	// 1. .zip hashes filename only (case-sensitive suffix match).
	zipPath := filepath.Join(dir, "Super Mario World (USA).zip")
	if err := os.WriteFile(zipPath, []byte("zip-bytes-ignored"), 0o644); err != nil {
		t.Fatal(err)
	}
	gotZip, err := ComputeCacheID(zipPath)
	if err != nil {
		t.Fatalf("ComputeCacheID zip: %v", err)
	}
	wantZip := sha1Hex([]byte("Super Mario World (USA).zip"))
	if gotZip != wantZip {
		t.Fatalf("zip hash mismatch: got %s, want %s", gotZip, wantZip)
	}

	// 2. Uppercase .ZIP is NOT in the case-sensitive suffix set, so it hashes content.
	upperZipPath := filepath.Join(dir, "Game.ZIP")
	upperContent := []byte("actual-content-for-uppercase-zip")
	if err := os.WriteFile(upperZipPath, upperContent, 0o644); err != nil {
		t.Fatal(err)
	}
	gotUpper, err := ComputeCacheID(upperZipPath)
	if err != nil {
		t.Fatalf("ComputeCacheID .ZIP: %v", err)
	}
	wantUpper := sha1Hex(upperContent)
	if gotUpper != wantUpper {
		t.Fatalf(".ZIP hash mismatch: got %s, want %s", gotUpper, wantUpper)
	}

	// 3. Small ROM hashes file contents.
	romPath := filepath.Join(dir, "Tetris.gb")
	romContent := []byte("nintendo-tetris-rom-data")
	if err := os.WriteFile(romPath, romContent, 0o644); err != nil {
		t.Fatal(err)
	}
	gotROM, err := ComputeCacheID(romPath)
	if err != nil {
		t.Fatalf("ComputeCacheID rom: %v", err)
	}
	if wantROM := sha1Hex(romContent); gotROM != wantROM {
		t.Fatalf("rom hash mismatch: got %s, want %s", gotROM, wantROM)
	}

	// 4. Empty file hashes filename only.
	emptyPath := filepath.Join(dir, "Empty.nes")
	if err := os.WriteFile(emptyPath, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	gotEmpty, err := ComputeCacheID(emptyPath)
	if err != nil {
		t.Fatalf("ComputeCacheID empty: %v", err)
	}
	if wantEmpty := sha1Hex([]byte("Empty.nes")); gotEmpty != wantEmpty {
		t.Fatalf("empty hash mismatch: got %s, want %s", gotEmpty, wantEmpty)
	}

	// 5. File > 50 MiB hashes filename only.
	bigPath := filepath.Join(dir, "BigDisc.iso")
	f, err := os.Create(bigPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Truncate(52428801); err != nil {
		f.Close()
		t.Fatal(err)
	}
	f.Close()
	gotBig, err := ComputeCacheID(bigPath)
	if err != nil {
		t.Fatalf("ComputeCacheID big: %v", err)
	}
	if wantBig := sha1Hex([]byte("BigDisc.iso")); gotBig != wantBig {
		t.Fatalf("big file hash mismatch: got %s, want %s", gotBig, wantBig)
	}
}

func TestDBReadWriteRoundTripAndLegacySHA1(t *testing.T) {
	cacheDir := t.TempDir()

	// Missing db.xml returns nil, nil.
	res, err := ReadDB(cacheDir)
	if err != nil || res != nil {
		t.Fatalf("expected nil, nil for missing db.xml; got %v, %v", res, err)
	}

	// Create valid media file inside cacheDir and an outside file for traversal check.
	coverRel := filepath.Join("covers", "screenscraper", "abc123")
	coverFull := filepath.Join(cacheDir, coverRel)
	if err := os.MkdirAll(filepath.Dir(coverFull), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(coverFull, []byte("pngdata"), 0o644); err != nil {
		t.Fatal(err)
	}

	outsideDir := t.TempDir()
	outsideFile := filepath.Join(outsideDir, "secret.png")
	if err := os.WriteFile(outsideFile, []byte("secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	relToOutside, err := filepath.Rel(cacheDir, outsideFile)
	if err != nil {
		t.Fatal(err)
	}

	rawXML := `<?xml version="1.0" encoding="UTF-8"?>
<resources>
  <resource sha1="legacyid1" type="title" timestamp="1000">Legacy Game</resource>
  <resource id="abc123" type="cover" source="screenscraper" timestamp="2000">` + filepath.ToSlash(coverRel) + `</resource>
  <resource id="abc123" type="screenshot" source="screenscraper" timestamp="2001">screenshots/missing.png</resource>
  <resource id="abc123" type="cover" source="evil" timestamp="3000">` + filepath.ToSlash(relToOutside) + `</resource>
</resources>
`
	if err := os.WriteFile(filepath.Join(cacheDir, "db.xml"), []byte(rawXML), 0o644); err != nil {
		t.Fatal(err)
	}

	parsed, err := ReadDB(cacheDir)
	if err != nil {
		t.Fatalf("ReadDB: %v", err)
	}
	if len(parsed) != 2 {
		t.Fatalf("expected 2 valid resources, got %d: %+v", len(parsed), parsed)
	}
	if parsed[0].ID != "legacyid1" || parsed[0].Source != "generic" || parsed[0].Value != "Legacy Game" {
		t.Fatalf("unexpected legacy resource: %+v", parsed[0])
	}
	if parsed[1].ID != "abc123" || parsed[1].Type != "cover" || parsed[1].Source != "screenscraper" {
		t.Fatalf("unexpected cover resource: %+v", parsed[1])
	}

	// WriteDB and re-read round-trip.
	if err := WriteDB(cacheDir, parsed); err != nil {
		t.Fatalf("WriteDB: %v", err)
	}
	rawWritten, err := os.ReadFile(filepath.Join(cacheDir, "db.xml"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(string(rawWritten), `<?xml version="1.0" encoding="UTF-8"?>`) {
		t.Fatalf("missing XML declaration in db.xml: %s", string(rawWritten))
	}

	roundTrip, err := ReadDB(cacheDir)
	if err != nil {
		t.Fatalf("ReadDB roundTrip: %v", err)
	}
	if len(roundTrip) != 2 || roundTrip[0] != parsed[0] || roundTrip[1] != parsed[1] {
		t.Fatalf("round-trip mismatch: got %+v, want %+v", roundTrip, parsed)
	}
}

func TestPrioritiesReadWriteAndUserOverride(t *testing.T) {
	cacheDir := t.TempDir()

	if p, err := ReadPriorities(cacheDir); err != nil || p != nil {
		t.Fatalf("expected nil, nil for missing priorities.xml; got %v, %v", p, err)
	}

	orders := []PriorityOrder{
		{Type: "title", Sources: []string{"screenscraper", "thegamesdb"}},
		{Type: "cover", Sources: []string{"thegamesdb", "screenscraper"}},
	}
	if err := WritePriorities(cacheDir, orders); err != nil {
		t.Fatalf("WritePriorities: %v", err)
	}
	gotOrders, err := ReadPriorities(cacheDir)
	if err != nil {
		t.Fatalf("ReadPriorities: %v", err)
	}
	if len(gotOrders) != 2 || gotOrders[0].Type != "title" || len(gotOrders[0].Sources) != 2 {
		t.Fatalf("priorities round-trip mismatch: %+v", gotOrders)
	}

	// Test resolution: "user" wins even with oldest timestamp and without being listed in priorities.xml.
	candidates := []Resource{
		{ID: "id1", Type: "title", Source: "thegamesdb", Timestamp: 9000, Value: "TGDB"},
		{ID: "id1", Type: "title", Source: "screenscraper", Timestamp: 1000, Value: "SS"},
		{ID: "id1", Type: "title", Source: "user", Timestamp: 10, Value: "User Override"},
	}
	winner, ok := pickWinningResource(candidates, gotOrders[0].Sources)
	if !ok || winner.Source != "user" || winner.Value != "User Override" {
		t.Fatalf("expected user override to win, got %+v (ok=%v)", winner, ok)
	}

	// Without user, configured priority ("screenscraper") beats higher-timestamp "thegamesdb".
	winner, ok = pickWinningResource(candidates[:2], gotOrders[0].Sources)
	if !ok || winner.Source != "screenscraper" || winner.Value != "SS" {
		t.Fatalf("expected screenscraper to win by priority, got %+v", winner)
	}

	// Without matching configured priority, highest timestamp wins (last entry wins ties).
	fallbackCandidates := []Resource{
		{ID: "id1", Type: "description", Source: "mobygames", Timestamp: 500, Value: "First"},
		{ID: "id1", Type: "description", Source: "openretro", Timestamp: 500, Value: "Second"},
	}
	winner, ok = pickWinningResource(fallbackCandidates, nil)
	if !ok || winner.Value != "Second" {
		t.Fatalf("expected last entry on timestamp tie, got %+v", winner)
	}
}

func TestScanPlatform(t *testing.T) {
	inputDir := t.TempDir()
	cacheDir := t.TempDir()

	// Empty inputDir still populates Priorities and TotalResources from db.xml.
	coverRel := filepath.Join("covers", "ss", "c1")
	if err := os.MkdirAll(filepath.Join(cacheDir, filepath.Dir(coverRel)), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cacheDir, coverRel), []byte("cover-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Create ROM files:
	// - zelda.nes (complete: title + cover)
	// - mario.zip (partial: title only, no visual asset)
	// - metroid.nes (missing: no resources; resolved via quickid.xml)
	// - sub/contra.7z (only seen when subdirs=true)
	// - ignored files: .hidden.nes, gamelist.xml, metadata.pegasus.txt, media/art.nes
	zeldaPath := filepath.Join(inputDir, "zelda.nes")
	marioPath := filepath.Join(inputDir, "mario.zip")
	metroidPath := filepath.Join(inputDir, "metroid.nes")
	if err := os.WriteFile(zeldaPath, []byte("zelda-rom"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(marioPath, []byte("mario-zip"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(metroidPath, []byte("metroid-rom"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(inputDir, ".hidden.nes"), []byte("hidden"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(inputDir, "gamelist.xml"), []byte("<gameList/>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(inputDir, "metadata.pegasus.txt"), []byte("game: x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(inputDir, "media"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(inputDir, "media", "art.nes"), []byte("ignored"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(inputDir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(inputDir, "sub", "contra.7z"), []byte("contra"), 0o644); err != nil {
		t.Fatal(err)
	}

	zeldaID, err := ComputeCacheID(zeldaPath)
	if err != nil {
		t.Fatal(err)
	}
	marioID, err := ComputeCacheID(marioPath)
	if err != nil {
		t.Fatal(err)
	}

	// Write quickid.xml with a future timestamp for metroid.nes to verify quickid lookup is used.
	metroidStat, err := os.Stat(metroidPath)
	if err != nil {
		t.Fatal(err)
	}
	quickIDFromCache := "quickid-metroid-override-0000000000000000"
	quickXML := `<?xml version="1.0" encoding="UTF-8"?>
<quickids>
  <quickid filepath="` + metroidPath + `" timestamp="` + strconv.FormatInt(metroidStat.ModTime().UnixMilli()+1000, 10) + `" id="` + quickIDFromCache + `"/>
</quickids>
`
	if err := os.WriteFile(filepath.Join(cacheDir, "quickid.xml"), []byte(quickXML), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := WritePriorities(cacheDir, []PriorityOrder{
		{Type: "title", Sources: []string{"screenscraper", "thegamesdb"}},
	}); err != nil {
		t.Fatal(err)
	}

	if err := WriteDB(cacheDir, []Resource{
		{ID: zeldaID, Type: "title", Source: "thegamesdb", Timestamp: 9999, Value: "Wrong Zelda"},
		{ID: zeldaID, Type: "title", Source: "screenscraper", Timestamp: 1000, Value: "The Legend of Zelda"},
		{ID: zeldaID, Type: "cover", Source: "screenscraper", Timestamp: 1000, Value: filepath.ToSlash(coverRel)},
		{ID: marioID, Type: "title", Source: "screenscraper", Timestamp: 1000, Value: "Super Mario"},
	}); err != nil {
		t.Fatal(err)
	}

	// Missing inputDir returns valid PlatformLibrary with db stats & priorities.
	emptyLib, err := ScanPlatform("nes", filepath.Join(t.TempDir(), "missing"), cacheDir, []string{"*.nes"}, false)
	if err != nil {
		t.Fatalf("ScanPlatform missing inputDir: %v", err)
	}
	if len(emptyLib.Entries) != 0 || emptyLib.Stats.TotalResources != 4 || len(emptyLib.Priorities) != 1 {
		t.Fatalf("unexpected emptyLib: %+v", emptyLib)
	}

	// Scan non-recursive: expects mario.zip, metroid.nes, zelda.nes (sorted case-insensitively).
	lib, err := ScanPlatform("nes", inputDir, cacheDir, []string{"*.NES"}, false)
	if err != nil {
		t.Fatalf("ScanPlatform: %v", err)
	}
	if lib.Stats.TotalROMs != 3 || lib.Stats.CompleteCount != 1 || lib.Stats.PartialCount != 1 || lib.Stats.MissingCount != 1 {
		t.Fatalf("unexpected stats: %+v", lib.Stats)
	}
	if lib.Entries[0].FileName != "mario.zip" || lib.Entries[1].FileName != "metroid.nes" || lib.Entries[2].FileName != "zelda.nes" {
		t.Fatalf("unexpected entry order: %+v", lib.Entries)
	}
	if lib.Entries[0].Status != "partial" || lib.Entries[1].Status != "missing" || lib.Entries[2].Status != "complete" {
		t.Fatalf("unexpected statuses: %s, %s, %s", lib.Entries[0].Status, lib.Entries[1].Status, lib.Entries[2].Status)
	}
	if lib.Entries[1].CacheID != quickIDFromCache {
		t.Fatalf("expected quickid cache ID %q, got %q", quickIDFromCache, lib.Entries[1].CacheID)
	}
	if lib.Entries[2].Metadata.Title != "The Legend of Zelda" {
		t.Fatalf("expected priority-resolved title, got %q", lib.Entries[2].Metadata.Title)
	}
	coverAsset, ok := lib.Entries[2].Media["cover"]
	if !ok || !coverAsset.Exists || coverAsset.SizeBytes != int64(len("cover-bytes")) {
		t.Fatalf("unexpected cover asset: %+v (ok=%v)", coverAsset, ok)
	}

	// Scan recursive: includes sub/contra.7z via default *.7z format, still ignores media/art.nes.
	libRec, err := ScanPlatform("nes", inputDir, cacheDir, []string{"*.nes"}, true)
	if err != nil {
		t.Fatalf("ScanPlatform recursive: %v", err)
	}
	if libRec.Stats.TotalROMs != 4 || libRec.Entries[0].FileName != "contra.7z" {
		t.Fatalf("unexpected recursive scan result: stats=%+v first=%+v", libRec.Stats, libRec.Entries[0])
	}
}

func TestSetUserMetadataAndDeleteResource(t *testing.T) {
	cacheDir := t.TempDir()

	coverRel := filepath.Join("covers", "ss", "rom1")
	coverFull := filepath.Join(cacheDir, coverRel)
	if err := os.MkdirAll(filepath.Dir(coverFull), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(coverFull, []byte("img"), 0o644); err != nil {
		t.Fatal(err)
	}

	initial := []Resource{
		{ID: "rom1", Type: "title", Source: "screenscraper", Timestamp: 100, Value: "Scraped Title"},
		{ID: "rom1", Type: "title", Source: "user", Timestamp: 200, Value: "Old User Title"},
		{ID: "rom1", Type: "cover", Source: "screenscraper", Timestamp: 300, Value: filepath.ToSlash(coverRel)},
		{ID: "other", Type: "title", Source: "screenscraper", Timestamp: 400, Value: "Keep Me"},
	}
	if err := WriteDB(cacheDir, initial); err != nil {
		t.Fatal(err)
	}

	// Invalid type is rejected.
	if err := SetUserMetadata(cacheDir, "rom1", map[string]string{"cover": "bad"}); err == nil {
		t.Fatal("expected error for non-textual type in SetUserMetadata")
	}

	// Update title, map genres -> tags, and clear old user entry if whitespace.
	if err := SetUserMetadata(cacheDir, "rom1", map[string]string{
		"title":  "New User Title",
		"genres": "Action, RPG",
	}); err != nil {
		t.Fatalf("SetUserMetadata: %v", err)
	}

	afterUpdate, err := ReadDB(cacheDir)
	if err != nil {
		t.Fatal(err)
	}
	// Expect: screenscraper title, cover, other title, user title, user tags = 5 entries.
	if len(afterUpdate) != 5 {
		t.Fatalf("expected 5 resources after SetUserMetadata, got %d: %+v", len(afterUpdate), afterUpdate)
	}

	// Clearing user title with whitespace removes the user title entry while keeping scraped & other entries.
	if err := SetUserMetadata(cacheDir, "rom1", map[string]string{"title": "   "}); err != nil {
		t.Fatalf("SetUserMetadata clear: %v", err)
	}
	afterClear, err := ReadDB(cacheDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(afterClear) != 4 {
		t.Fatalf("expected 4 resources after clearing user title, got %d: %+v", len(afterClear), afterClear)
	}

	// DeleteResource removes cover entry and deletes the file on disk.
	if err := DeleteResource(cacheDir, "rom1", "cover", "screenscraper"); err != nil {
		t.Fatalf("DeleteResource: %v", err)
	}
	if _, err := os.Stat(coverFull); !os.IsNotExist(err) {
		t.Fatalf("expected cover file to be deleted, stat err=%v", err)
	}
	afterDelete, err := ReadDB(cacheDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(afterDelete) != 3 {
		t.Fatalf("expected 3 resources after DeleteResource, got %d: %+v", len(afterDelete), afterDelete)
	}

	// Verify ReadQuickIDs on missing file returns nil, nil.
	qids, err := ReadQuickIDs(cacheDir)
	if err != nil || qids != nil {
		t.Fatalf("expected nil, nil for missing quickid.xml; got %v, %v", qids, err)
	}
}

func TestResolveCacheFileRejectsSymlinkEscape(t *testing.T) {
	cacheDir := t.TempDir()
	outsideDir := t.TempDir()

	outsideFile := filepath.Join(outsideDir, "secret.png")
	if err := os.WriteFile(outsideFile, []byte("secret-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}

	coversDir := filepath.Join(cacheDir, "covers")
	if err := os.MkdirAll(coversDir, 0o755); err != nil {
		t.Fatal(err)
	}
	escapeLink := filepath.Join(coversDir, "escape")
	if err := os.Symlink(outsideDir, escapeLink); err != nil {
		t.Fatalf("Symlink failed: %v", err)
	}

	// Also create a valid cover inside cacheDir to verify normal entries remain intact.
	validRel := filepath.Join("covers", "valid.png")
	if err := os.WriteFile(filepath.Join(cacheDir, validRel), []byte("valid-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}

	rawXML := `<?xml version="1.0" encoding="UTF-8"?>
<resources>
  <resource id="esc1" type="cover" source="evil" timestamp="1000">covers/escape/secret.png</resource>
  <resource id="esc2" type="cover" source="evil" timestamp="1001">covers/escape/missing.png</resource>
  <resource id="ok1" type="cover" source="screenscraper" timestamp="2000">covers/valid.png</resource>
</resources>
`
	if err := os.WriteFile(filepath.Join(cacheDir, "db.xml"), []byte(rawXML), 0o644); err != nil {
		t.Fatal(err)
	}

	// ReadDB must skip/reject the escaped binary entries (both existing and non-existing targets).
	parsed, err := ReadDB(cacheDir)
	if err != nil {
		t.Fatalf("ReadDB: %v", err)
	}
	if len(parsed) != 1 || parsed[0].ID != "ok1" {
		t.Fatalf("expected only valid resource ok1, got %+v", parsed)
	}

	// resolveCacheFile must reject both existing and non-existing targets via escaped symlink.
	if _, ok := resolveCacheFile(cacheDir, "covers/escape/secret.png"); ok {
		t.Fatal("expected resolveCacheFile to reject existing file behind symlink escape")
	}
	if _, ok := resolveCacheFile(cacheDir, "covers/escape/missing.png"); ok {
		t.Fatal("expected resolveCacheFile to reject non-existing file behind symlink escape")
	}

	// DeleteResource must not delete outsideFile and must ensure escaped entry is removed from db.xml.
	if err := DeleteResource(cacheDir, "esc1", "cover", "evil"); err != nil {
		t.Fatalf("DeleteResource: %v", err)
	}
	if data, err := os.ReadFile(outsideFile); err != nil || string(data) != "secret-bytes" {
		t.Fatalf("outside file was modified or deleted: data=%q err=%v", string(data), err)
	}
	dbData, err := os.ReadFile(filepath.Join(cacheDir, "db.xml"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(dbData), "covers/escape/secret.png") {
		t.Fatalf("expected escaped entry to be removed from db.xml, got:\n%s", string(dbData))
	}
}
