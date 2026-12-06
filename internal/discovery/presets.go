package discovery

import (
	"strings"
	"unicode"

	"github.com/bobbyrc/merdeka/internal/skyscraper"
)

// LayoutPreset describes a supported ROM directory and frontend layout preset.
type LayoutPreset struct {
	ID                 string `json:"id"` // "auto" | "batocera" | "esde" | "emulationstation" | "retrobat" | "onion" | "garlic" | "muos" | "retroarch" | "pegasus" | "attractmode"
	Name               string `json:"name"`
	Description        string `json:"description"`
	SkyscraperFrontend string `json:"skyscraperFrontend"` // "-f" value passed to Skyscraper
}

var layoutPresets = []LayoutPreset{
	{
		ID:                 "auto",
		Name:               "Auto-detect (Recommended)",
		Description:        "Automatically detect ROM folder structure and frontend layout",
		SkyscraperFrontend: "",
	},
	{
		ID:                 "batocera",
		Name:               "Batocera / Knulli / Rocknix / JELOS",
		Description:        "gamelist.xml and media stored directly inside each system ROM folder",
		SkyscraperFrontend: "batocera",
	},
	{
		ID:                 "esde",
		Name:               "ES-DE / EmuDeck",
		Description:        "Centralized ES-DE/gamelists and ES-DE/downloaded_media folders",
		SkyscraperFrontend: "esde",
	},
	{
		ID:                 "emulationstation",
		Name:               "EmulationStation / RetroPie / ArkOS / AmberELEC",
		Description:        "gamelist.xml in each ROM folder with media stored in media/",
		SkyscraperFrontend: "emulationstation",
	},
	{
		ID:                 "retrobat",
		Name:               "RetroBat",
		Description:        "gamelist.xml in each ROM folder with media stored in media/",
		SkyscraperFrontend: "retrobat",
	},
	{
		ID:                 "onion",
		Name:               "OnionOS / Miyoo Mini",
		Description:        "Miyoo Mini Roms/<SYS> folders with boxart synced to <SYS>/Imgs/",
		SkyscraperFrontend: "emulationstation",
	},
	{
		ID:                 "garlic",
		Name:               "GarlicOS / MinUI",
		Description:        "Anbernic RG35XX Roms/<SYS> folders with boxart synced to <SYS>/Imgs/",
		SkyscraperFrontend: "emulationstation",
	},
	{
		ID:                 "muos",
		Name:               "muOS (Anbernic)",
		Description:        "muOS ROM folders using EmulationStation gamelist and media output",
		SkyscraperFrontend: "emulationstation",
	},
	{
		ID:                 "retroarch",
		Name:               "RetroArch",
		Description:        "Generates .lpl playlists and thumbnails in playlists/ and thumbnails/",
		SkyscraperFrontend: "retroarch",
	},
	{
		ID:                 "pegasus",
		Name:               "Pegasus Frontend",
		Description:        "metadata.pegasus.txt and media/ inside each ROM folder",
		SkyscraperFrontend: "pegasus",
	},
	{
		ID:                 "attractmode",
		Name:               "Attract-Mode",
		Description:        "Attract-Mode romlist and media/ output",
		SkyscraperFrontend: "attractmode",
	},
}

// ListLayouts returns all supported frontend/CFW layout presets starting with "auto".
func ListLayouts() []LayoutPreset {
	out := make([]LayoutPreset, len(layoutPresets))
	copy(out, layoutPresets)
	return out
}

func findLayoutPreset(id string) (LayoutPreset, bool) {
	norm := strings.ToLower(strings.TrimSpace(id))
	for _, p := range layoutPresets {
		if p.ID == norm {
			return p, true
		}
	}
	return LayoutPreset{}, false
}

// cfwFolderAliases maps common CFW, handheld, and frontend folder names to
// ordered candidate Skyscraper platform IDs.
var cfwFolderAliases = map[string][]string{
	// Nintendo
	"fc":           {"nes"},
	"famicom":      {"nes"},
	"nes":          {"nes"},
	"fds":          {"fds"},
	"sfc":          {"snes"},
	"superfamicom": {"snes"},
	"snes":         {"snes"},
	"snesmsu1":     {"snes"},
	"gb":           {"gb"},
	"sgb":          {"gb"},
	"gbc":          {"gbc"},
	"gba":          {"gba"},
	"n64":          {"n64"},
	"n64dd":        {"n64"},
	"nds":          {"nds"},
	"ds":           {"nds"},
	"3ds":          {"3ds"},
	"n3ds":         {"3ds"},
	"gc":           {"gc"},
	"ngc":          {"gc"},
	"gamecube":     {"gc"},
	"wii":          {"wii"},
	"wiiu":         {"wiiu"},
	"switch":       {"switch"},
	"vb":           {"virtualboy"},
	"virtualboy":   {"virtualboy"},
	"gw":           {"gameandwatch"},
	"gameandwatch": {"gameandwatch"},
	"poke":         {"pokemini"},
	"pokemini":     {"pokemini"},

	// Sega
	"md":           {"megadrive"},
	"megadrive":    {"megadrive"},
	"genesis":      {"megadrive"},
	"gen":          {"megadrive"},
	"ms":           {"mastersystem"},
	"sms":          {"mastersystem"},
	"mastersystem": {"mastersystem"},
	"gg":           {"gamegear"},
	"gamegear":     {"gamegear"},
	"scd":          {"segacd"},
	"segacd":       {"segacd"},
	"megacd":       {"segacd"},
	"32x":          {"sega32x"},
	"sega32x":      {"sega32x"},
	"thirtytwox":   {"sega32x"},
	"saturn":       {"saturn"},
	"dc":           {"dreamcast"},
	"dreamcast":    {"dreamcast"},
	"sg1000":       {"sg-1000"},
	"sg-1000":      {"sg-1000"},
	"naomi":        {"naomi"},
	"atomiswave":   {"atomiswave"},

	// Sony
	"ps":          {"psx"},
	"ps1":         {"psx"},
	"psx":         {"psx"},
	"playstation": {"psx"},
	"ps2":         {"ps2"},
	"psp":         {"psp"},
	"pspminis":    {"psp"},
	"psvita":      {"psvita"},
	"vita":        {"psvita"},

	// Arcade / SNK / NEC / Atari / Others
	"arcade":          {"arcade"},
	"mame":            {"arcade"},
	"mame2003":        {"arcade"},
	"mame2003plus":    {"arcade"},
	"mame2010":        {"arcade"},
	"mame-libretro":   {"arcade"},
	"fba":             {"fba", "arcade"},
	"fbneo":           {"fba", "arcade"},
	"fbalpha":         {"fba", "arcade"},
	"cps":             {"fba", "arcade"},
	"cps1":            {"fba", "arcade"},
	"cps2":            {"fba", "arcade"},
	"cps3":            {"fba", "arcade"},
	"neogeo":          {"neogeo", "arcade"},
	"neogeocd":        {"neogeocd", "neogeo"},
	"ngp":             {"ngp"},
	"ngpc":            {"ngpc", "ngp"},
	"pce":             {"pcengine"},
	"tg16":            {"pcengine"},
	"turbografx":      {"pcengine"},
	"turbografx16":    {"pcengine"},
	"pcengine":        {"pcengine"},
	"supergrafx":      {"supergrafx", "pcengine"},
	"sgfx":            {"supergrafx", "pcengine"},
	"pcecd":           {"pcenginecd", "pcengine"},
	"tgcd":            {"pcenginecd", "pcengine"},
	"tg16cd":          {"pcenginecd", "pcengine"},
	"turbografxcd":    {"pcenginecd", "pcengine"},
	"pcenginecd":      {"pcenginecd", "pcengine"},
	"ws":              {"wonderswan"},
	"wonderswan":      {"wonderswan"},
	"wsc":             {"wonderswancolor", "wonderswan"},
	"wonderswancolor": {"wonderswancolor", "wonderswan"},
	"a2600":           {"atari2600"},
	"atari":           {"atari2600"},
	"atari2600":       {"atari2600"},
	"a5200":           {"atari5200"},
	"atari5200":       {"atari5200"},
	"a7800":           {"atari7800"},
	"atari7800":       {"atari7800"},
	"lynx":            {"atarilynx"},
	"atarilynx":       {"atarilynx"},
	"jaguar":          {"atarijaguar"},
	"atarijaguar":     {"atarijaguar"},
	"coleco":          {"coleco"},
	"colecovision":    {"coleco"},
	"intv":            {"intellivision"},
	"intellivision":   {"intellivision"},
	"vectrex":         {"vectrex"},
	"pico":            {"pico8"},
	"pico8":           {"pico8"},
	"pico-8":          {"pico8"},
	"tic":             {"tic80"},
	"tic80":           {"tic80"},
	"tic-80":          {"tic80"},
	"amiga":           {"amiga"},
	"amiga500":        {"amiga"},
	"amiga1200":       {"amiga"},
	"c64":             {"c64"},
	"msx":             {"msx"},
	"msx1":            {"msx"},
	"msx2":            {"msx"},
	"zx":              {"zxspectrum"},
	"zxs":             {"zxspectrum"},
	"zxspectrum":      {"zxspectrum"},
	"dos":             {"pc"},
	"pc":              {"pc"},
	"dosbox":          {"pc"},
	"scummvm":         {"scummvm"},
	"3do":             {"3do"},
	"panasonic3do":    {"3do"},
	"pcfx":            {"pcfx"},
	"channelf":        {"channelf"},
	"odyssey2":        {"videopac"},
	"videopac":        {"videopac"},
	"x68000":          {"x68000"},
	"ports":           {"ports"},
}

var commonVendorPrefixes = []string{
	"nintendo - ",
	"sega - ",
	"sony - ",
	"nec - ",
	"snk - ",
	"atari - ",
	"commodore - ",
	"microsoft - ",
	"bandai - ",
	"the 3do company - ",
	"amstrad - ",
	"sinclair - ",
	"philips - ",
	"mattel - ",
	"coleco - ",
	"gce - ",
	"magnavox - ",
}

var commonFolderSuffixes = []string{
	" roms",
	"-roms",
	"_roms",
}

var compactFolderReplacer = strings.NewReplacer("-", "", "_", "", " ", "")

// MapFolderToPlatform maps a ROM folder name to a Skyscraper platform ID from platforms.
func MapFolderToPlatform(folderName string, platforms []skyscraper.Platform) (platformID string, ok bool) {
	norm := strings.ToLower(strings.TrimSpace(folderName))
	if norm == "" || len(platforms) == 0 {
		return "", false
	}

	byID := make(map[string]skyscraper.Platform, len(platforms))
	for _, p := range platforms {
		byID[strings.ToLower(p.ID)] = p
	}

	if id, found := matchPlatformNormalized(norm, platforms, byID); found {
		return id, true
	}

	stripped := stripFolderAffixes(norm)
	if stripped != "" && stripped != norm {
		if id, found := matchPlatformNormalized(stripped, platforms, byID); found {
			return id, true
		}
	}

	return "", false
}

func matchPlatformNormalized(norm string, platforms []skyscraper.Platform, byID map[string]skyscraper.Platform) (string, bool) {
	// Step 1: Exact match against p.ID (case-insensitive).
	if p, ok := byID[norm]; ok {
		return p.ID, true
	}

	// Step 2: CFW/handheld alias map, verifying target ID exists in platforms.
	if candidates, ok := cfwFolderAliases[norm]; ok {
		for _, targetID := range candidates {
			if p, exists := byID[strings.ToLower(targetID)]; exists {
				return p.ID, true
			}
		}
	}

	// Step 2b: Punctuation-stripped match (handles hyphen/underscore/space variants like "tg-cd", "sega-cd", "pc-fx").
	compact := compactFolderReplacer.Replace(norm)
	if compact != "" && compact != norm {
		if p, ok := byID[compact]; ok {
			return p.ID, true
		}
		if candidates, ok := cfwFolderAliases[compact]; ok {
			for _, targetID := range candidates {
				if p, exists := byID[strings.ToLower(targetID)]; exists {
					return p.ID, true
				}
			}
		}
	}

	// Step 3: Exact match against RetroArchDBName (full or vendor-stripped).
	for _, p := range platforms {
		dbName := strings.ToLower(strings.TrimSpace(p.RetroArchDBName))
		if dbName == "" {
			continue
		}
		if dbName == norm || stripVendorPrefix(dbName) == norm {
			return p.ID, true
		}
	}

	// Step 4: Exact match against p.Aliases (case-insensitive).
	for _, p := range platforms {
		for _, alias := range p.Aliases {
			if strings.ToLower(strings.TrimSpace(alias)) == norm {
				return p.ID, true
			}
		}
	}

	return "", false
}

func stripFolderAffixes(name string) string {
	s := stripVendorPrefix(name)
	for _, suffix := range commonFolderSuffixes {
		if strings.HasSuffix(s, suffix) {
			s = strings.TrimSpace(strings.TrimSuffix(s, suffix))
		}
	}
	return s
}

func stripVendorPrefix(name string) string {
	for _, prefix := range commonVendorPrefixes {
		if strings.HasPrefix(name, prefix) {
			return strings.TrimSpace(strings.TrimPrefix(name, prefix))
		}
	}
	return name
}

func friendlyPlatformName(p skyscraper.Platform) string {
	if dbName := strings.TrimSpace(p.RetroArchDBName); dbName != "" {
		return dbName
	}
	if len(p.Aliases) > 0 && strings.TrimSpace(p.Aliases[0]) != "" {
		return cleanTitleCase(strings.TrimSpace(p.Aliases[0]))
	}
	return cleanTitleCase(p.ID)
}

func cleanTitleCase(s string) string {
	words := strings.Fields(s)
	for i, w := range words {
		if w == "" {
			continue
		}
		hasUpper := false
		for _, r := range w {
			if unicode.IsUpper(r) {
				hasUpper = true
				break
			}
		}
		if hasUpper {
			continue
		}
		runes := []rune(w)
		runes[0] = unicode.ToUpper(runes[0])
		words[i] = string(runes)
	}
	return strings.Join(words, " ")
}
