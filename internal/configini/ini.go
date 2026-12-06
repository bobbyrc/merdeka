package configini

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
)

// Section represents a parsed [section] block in config.ini.
type Section struct {
	Name   string            `json:"name"`
	Kind   SectionKind       `json:"kind"`
	Values map[string]string `json:"values"`
}

// Document represents a loaded or parsed config.ini file.
type Document struct {
	Path     string    `json:"path"`
	Exists   bool      `json:"exists"`
	Sections []Section `json:"sections"`
	Raw      string    `json:"raw"`
}

// ValidationIssue describes a configuration error or warning found in sections.
type ValidationIssue struct {
	Section  string `json:"section"`
	Key      string `json:"key"`
	Severity string `json:"severity"` // "error" | "warning"
	Message  string `json:"message"`
}

// EffectivePlatformPaths contains the resolved filesystem paths for a platform.
type EffectivePlatformPaths struct {
	InputFolder    string `json:"inputFolder"`
	CacheFolder    string `json:"cacheFolder"`
	GameListFolder string `json:"gameListFolder"`
	MediaFolder    string `json:"mediaFolder"`
	ArtworkXML     string `json:"artworkXml"`
	Frontend       string `json:"frontend"`
}

// Parse parses raw config.ini content into a Document.
func Parse(raw string, path string) Document {
	cleaned := strings.TrimPrefix(raw, "\xEF\xBB\xBF")
	lines := splitLines(cleaned)

	sections := make([]Section, 0)
	sectionIdx := make(map[string]int)
	currentIdx := -1

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || isCommentLine(trimmed) {
			continue
		}
		if name, ok := parseSectionHeader(trimmed); ok {
			if idx, exists := sectionIdx[name]; exists {
				currentIdx = idx
			} else {
				sec := Section{
					Name:   name,
					Kind:   InferSectionKind(name),
					Values: make(map[string]string),
				}
				sections = append(sections, sec)
				currentIdx = len(sections) - 1
				sectionIdx[name] = currentIdx
			}
			continue
		}
		if currentIdx < 0 {
			continue
		}
		if kv, ok := parseKeyValueLine(line); ok {
			sections[currentIdx].Values[kv.key] = kv.value
		}
	}

	return Document{
		Path:     path,
		Exists:   raw != "",
		Sections: sections,
		Raw:      raw,
	}
}

// Load reads and parses config.ini from path. If the file does not exist,
// Load returns an empty Document with Exists=false and nil error.
func Load(path string) (Document, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return Document{
				Path:     path,
				Exists:   false,
				Sections: []Section{},
			}, nil
		}
		return Document{}, err
	}
	doc := Parse(string(data), path)
	doc.Exists = true
	return doc, nil
}

// Render produces updated config.ini text from sections while preserving comments,
// blank lines, and existing key ordering from existingRaw.
func Render(existingRaw string, sections []Section) string {
	eol := "\n"
	if strings.Contains(existingRaw, "\r\n") {
		eol = "\r\n"
	}

	targetMap := make(map[string]Section, len(sections))
	targetOrder := make([]string, 0, len(sections))
	for _, sec := range sections {
		if existing, dup := targetMap[sec.Name]; dup {
			for k, v := range sec.Values {
				existing.Values[k] = v
			}
			targetMap[sec.Name] = existing
			continue
		}
		copied := Section{
			Name:   sec.Name,
			Kind:   sec.Kind,
			Values: make(map[string]string, len(sec.Values)),
		}
		for k, v := range sec.Values {
			copied.Values[k] = v
		}
		targetMap[sec.Name] = copied
		targetOrder = append(targetOrder, sec.Name)
	}

	var outLines []string
	emittedSections := make(map[string]bool, len(sections))

	if existingRaw != "" {
		cleaned := strings.TrimPrefix(existingRaw, "\xEF\xBB\xBF")
		lines := splitLines(cleaned)

		inSection := false
		currentSection := ""
		sectionActive := false
		emittedKeys := make(map[string]bool)
		insertPos := -1

		flushNewKeys := func() {
			if !sectionActive || insertPos < 0 {
				return
			}
			sec := targetMap[currentSection]
			var newKeys []string
			for k := range sec.Values {
				if !emittedKeys[k] {
					newKeys = append(newKeys, k)
				}
			}
			if len(newKeys) == 0 {
				return
			}
			sort.Strings(newKeys)
			added := make([]string, len(newKeys))
			for i, k := range newKeys {
				added[i] = fmt.Sprintf("%s=%s", k, quoteINIValue(sec.Values[k]))
			}
			outLines = slices.Insert(outLines, insertPos, added...)
		}

		for _, line := range lines {
			trimmed := strings.TrimSpace(line)
			if name, ok := parseSectionHeader(trimmed); ok {
				flushNewKeys()
				inSection = true
				currentSection = name
				emittedKeys = make(map[string]bool)
				if _, exists := targetMap[name]; exists && !emittedSections[name] {
					sectionActive = true
					emittedSections[name] = true
					outLines = append(outLines, line)
					insertPos = len(outLines)
				} else {
					sectionActive = false
					insertPos = -1
				}
				continue
			}

			if !inSection {
				outLines = append(outLines, line)
				continue
			}

			if !sectionActive {
				continue
			}

			if trimmed == "" || isCommentLine(trimmed) {
				outLines = append(outLines, line)
				continue
			}

			if kv, ok := parseKeyValueLine(line); ok {
				sec := targetMap[currentSection]
				if newVal, exists := sec.Values[kv.key]; exists && !emittedKeys[kv.key] {
					emittedKeys[kv.key] = true
					renderedLine := kv.leading + kv.key + "=" + quoteINIValue(newVal) + kv.trailing
					outLines = append(outLines, renderedLine)
					insertPos = len(outLines)
				}
				continue
			}

			outLines = append(outLines, line)
		}

		flushNewKeys()
	}

	for _, name := range targetOrder {
		if emittedSections[name] {
			continue
		}
		sec := targetMap[name]
		if len(outLines) > 0 && strings.TrimSpace(outLines[len(outLines)-1]) != "" {
			outLines = append(outLines, "")
		}
		outLines = append(outLines, fmt.Sprintf("[%s]", sec.Name))
		keys := sortedKeys(sec.Values)
		for _, k := range keys {
			outLines = append(outLines, fmt.Sprintf("%s=%s", k, quoteINIValue(sec.Values[k])))
		}
	}

	if len(outLines) == 0 {
		return ""
	}
	return strings.Join(outLines, eol) + eol
}

// Save renders sections preserving comments from existingRaw and atomically writes path.
func Save(path string, existingRaw string, sections []Section) error {
	return SaveRaw(path, Render(existingRaw, sections))
}

// SaveRaw atomically writes raw config.ini content to path with 0o600 permissions.
func SaveRaw(path string, raw string) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".configini-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = tmp.Close()
			_ = os.Remove(tmpName)
		}
	}()

	if err := tmp.Chmod(0o600); err != nil {
		return err
	}
	if _, err := tmp.WriteString(raw); err != nil {
		return err
	}
	if err := tmp.Sync(); err != nil {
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

// Validate checks sections against the Skyscraper/Gemba config.ini schema.
func Validate(sections []Section) []ValidationIssue {
	var issues []ValidationIssue

	activeFrontend := resolveFrontend(sections)
	seenSections := make(map[string]bool, len(sections))

	for _, sec := range sections {
		if seenSections[sec.Name] {
			issues = append(issues, ValidationIssue{
				Section:  sec.Name,
				Key:      "",
				Severity: "warning",
				Message:  fmt.Sprintf("duplicate section [%s]", sec.Name),
			})
		}
		seenSections[sec.Name] = true

		kind := sec.Kind
		if kind == "" {
			kind = InferSectionKind(sec.Name)
		}

		for _, key := range sortedKeys(sec.Values) {
			val := sec.Values[key]
			spec, ok := schemaByKey[key]
			if !ok {
				issues = append(issues, ValidationIssue{
					Section:  sec.Name,
					Key:      key,
					Severity: "warning",
					Message:  fmt.Sprintf("unknown key %q", key),
				})
				continue
			}

			inAllowedKind := slices.Contains(spec.Sections, kind)
			if !inAllowedKind {
				issues = append(issues, ValidationIssue{
					Section:  sec.Name,
					Key:      key,
					Severity: "warning",
					Message:  fmt.Sprintf("key %q is not valid in [%s] (%s) section", key, sec.Name, kind),
				})
			}

			if len(spec.FrontendOnly) > 0 && inAllowedKind {
				if kind == KindFrontend {
					feName := strings.ToLower(strings.TrimSpace(sec.Name))
					if !slices.Contains(spec.FrontendOnly, feName) {
						issues = append(issues, ValidationIssue{
							Section:  sec.Name,
							Key:      key,
							Severity: "warning",
							Message:  fmt.Sprintf("key %q only applies to frontend(s): %s", key, strings.Join(spec.FrontendOnly, ", ")),
						})
					}
				} else if kind == KindMain || kind == KindPlatform {
					if !slices.Contains(spec.FrontendOnly, strings.ToLower(strings.TrimSpace(activeFrontend))) {
						issues = append(issues, ValidationIssue{
							Section:  sec.Name,
							Key:      key,
							Severity: "warning",
							Message:  fmt.Sprintf("key %q only applies to frontend(s): %s (active frontend is %q)", key, strings.Join(spec.FrontendOnly, ", "), activeFrontend),
						})
					}
				}
			}

			if len(spec.ScraperOnly) > 0 && kind == KindScraper && inAllowedKind {
				scraperName := strings.ToLower(strings.TrimSpace(sec.Name))
				if !slices.Contains(spec.ScraperOnly, scraperName) {
					issues = append(issues, ValidationIssue{
						Section:  sec.Name,
						Key:      key,
						Severity: "warning",
						Message:  fmt.Sprintf("key %q only applies to scraper(s): %s", key, strings.Join(spec.ScraperOnly, ", ")),
					})
				}
			}

			switch spec.Type {
			case "bool":
				if val != "true" && val != "false" {
					issues = append(issues, ValidationIssue{
						Section:  sec.Name,
						Key:      key,
						Severity: "error",
						Message:  fmt.Sprintf("key %q must be \"true\" or \"false\", got %q", key, val),
					})
				}
			case "int":
				n, err := strconv.Atoi(val)
				if err != nil {
					issues = append(issues, ValidationIssue{
						Section:  sec.Name,
						Key:      key,
						Severity: "error",
						Message:  fmt.Sprintf("key %q must be an integer, got %q", key, val),
					})
				} else {
					if spec.Min != nil && n < *spec.Min {
						issues = append(issues, ValidationIssue{
							Section:  sec.Name,
							Key:      key,
							Severity: "error",
							Message:  fmt.Sprintf("key %q must be >= %d, got %d", key, *spec.Min, n),
						})
					}
					if spec.Max != nil && n > *spec.Max {
						issues = append(issues, ValidationIssue{
							Section:  sec.Name,
							Key:      key,
							Severity: "error",
							Message:  fmt.Sprintf("key %q must be <= %d, got %d", key, *spec.Max, n),
						})
					}
				}
			case "enum":
				if !slices.Contains(spec.Options, val) {
					issues = append(issues, ValidationIssue{
						Section:  sec.Name,
						Key:      key,
						Severity: "error",
						Message:  fmt.Sprintf("key %q must be one of [%s], got %q", key, strings.Join(spec.Options, ", "), val),
					})
				}
			}
		}
	}

	return issues
}

// EffectivePaths resolves Skyscraper's effective paths for a platform using
// frontend defaults and [main] -> [<platform>] -> [<frontend>] precedence.
func EffectivePaths(sections []Section, platform, configDir, baseCacheDir, homeDir string) EffectivePlatformPaths {
	if homeDir == "" {
		if h, err := os.UserHomeDir(); err == nil {
			homeDir = h
		}
	}

	frontend := resolveFrontend(sections)
	feNormalized := strings.ToLower(strings.TrimSpace(frontend))

	mainSec := findSection(sections, "main")
	var platSec *Section
	if platform != "" && !strings.EqualFold(platform, "main") && !strings.EqualFold(platform, frontend) {
		platSec = findSection(sections, platform)
	}
	feSec := findSection(sections, frontend)

	var inputFolder, gameListFolder, mediaFolder string

	switch feNormalized {
	case "esde":
		esdeAppData := os.Getenv("ESDE_APPDATA_DIR")
		if esdeAppData == "" {
			esdeAppData = filepath.Join(homeDir, "ES-DE")
		} else {
			esdeAppData = resolvePath(esdeAppData, configDir, homeDir)
		}
		inputFolder = joinPlatform(filepath.Join(homeDir, "ROMs"), platform)
		gameListFolder = joinPlatform(filepath.Join(esdeAppData, "gamelists"), platform)
		mediaFolder = joinPlatform(filepath.Join(esdeAppData, "downloaded_media"), platform)
	case "batocera":
		inputFolder = joinPlatform("/userdata/roms", platform)
		gameListFolder = joinPlatform("/userdata/roms", platform)
		mediaFolder = joinPlatform("/userdata/roms", platform)
	case "attractmode":
		inputFolder = joinPlatform(filepath.Join(homeDir, "RetroPie", "roms"), platform)
		gameListFolder = filepath.Join(homeDir, ".attract", "romlists")
	case "retroarch":
		inputFolder = joinPlatform(filepath.Join(homeDir, "RetroPie", "roms"), platform)
		gameListFolder = filepath.Join(homeDir, ".config", "retroarch", "playlists")
		mediaFolder = joinPlatform(filepath.Join(homeDir, ".config", "retroarch", "thumbnails"), platform)
	default:
		inputFolder = joinPlatform(filepath.Join(homeDir, "RetroPie", "roms"), platform)
		gameListFolder = joinPlatform(filepath.Join(homeDir, "RetroPie", "roms"), platform)
	}

	cacheFolder := joinPlatform(resolvePath(baseCacheDir, configDir, homeDir), platform)
	artworkXML := resolvePath("artwork.xml", configDir, homeDir)

	// inputFolder: [main] (appends /<platform>) -> [<platform>] (no append) -> [<frontend>] (appends /<platform>)
	if v := sectionValue(mainSec, "inputFolder"); v != "" {
		inputFolder = joinPlatform(resolvePath(v, configDir, homeDir), platform)
	}
	if v := sectionValue(platSec, "inputFolder"); v != "" {
		inputFolder = resolvePath(v, configDir, homeDir)
	}
	if v := sectionValue(feSec, "inputFolder"); v != "" {
		inputFolder = joinPlatform(resolvePath(v, configDir, homeDir), platform)
	}

	// cacheFolder: [main] (appends /<platform>) -> [<platform>] (no append)
	if v := sectionValue(mainSec, "cacheFolder"); v != "" {
		cacheFolder = joinPlatform(resolvePath(v, configDir, homeDir), platform)
	}
	if v := sectionValue(platSec, "cacheFolder"); v != "" {
		cacheFolder = resolvePath(v, configDir, homeDir)
	}

	// gameListFolder: [main] (appends /<platform>) -> [<platform>] (no append) -> [<frontend>] (appends /<platform>)
	if v := sectionValue(mainSec, "gameListFolder"); v != "" {
		gameListFolder = joinPlatform(resolvePath(v, configDir, homeDir), platform)
	}
	if v := sectionValue(platSec, "gameListFolder"); v != "" {
		gameListFolder = resolvePath(v, configDir, homeDir)
	}
	if v := sectionValue(feSec, "gameListFolder"); v != "" {
		gameListFolder = joinPlatform(resolvePath(v, configDir, homeDir), platform)
	}

	// mediaFolder: [main] (appends /<platform>) -> [<platform>] (no append) -> [<frontend>] (appends /<platform>)
	mediaExplicit := false
	if v := sectionValue(mainSec, "mediaFolder"); v != "" {
		mediaFolder = joinPlatform(resolvePath(v, configDir, homeDir), platform)
		mediaExplicit = true
	}
	if v := sectionValue(platSec, "mediaFolder"); v != "" {
		mediaFolder = resolvePath(v, configDir, homeDir)
		mediaExplicit = true
	}
	if v := sectionValue(feSec, "mediaFolder"); v != "" {
		mediaFolder = joinPlatform(resolvePath(v, configDir, homeDir), platform)
		mediaExplicit = true
	}

	if !mediaExplicit && mediaFolder == "" {
		mediaSubdir := "media"
		if (feNormalized == "emulationstation" || feNormalized == "retrobat") && sectionValue(feSec, "mediaFolderHidden") == "true" {
			mediaSubdir = ".media"
		}
		mediaFolder = filepath.Join(gameListFolder, mediaSubdir)
	}

	// artworkXml: [main] -> [<platform>] -> [<frontend>] (file path, never appends /<platform>)
	if v := sectionValue(mainSec, "artworkXml"); v != "" {
		artworkXML = resolvePath(v, configDir, homeDir)
	}
	if v := sectionValue(platSec, "artworkXml"); v != "" {
		artworkXML = resolvePath(v, configDir, homeDir)
	}
	if v := sectionValue(feSec, "artworkXml"); v != "" {
		artworkXML = resolvePath(v, configDir, homeDir)
	}

	return EffectivePlatformPaths{
		InputFolder:    inputFolder,
		CacheFolder:    cacheFolder,
		GameListFolder: gameListFolder,
		MediaFolder:    mediaFolder,
		ArtworkXML:     artworkXML,
		Frontend:       frontend,
	}
}

func resolveFrontend(sections []Section) string {
	if mainSec := findSection(sections, "main"); mainSec != nil {
		if fe := strings.TrimSpace(sectionValue(mainSec, "frontend")); fe != "" {
			return fe
		}
	}
	return "emulationstation"
}

func findSection(sections []Section, name string) *Section {
	for i := range sections {
		if sections[i].Name == name {
			return &sections[i]
		}
	}
	for i := range sections {
		if strings.EqualFold(sections[i].Name, name) {
			return &sections[i]
		}
	}
	return nil
}

func sectionValue(sec *Section, key string) string {
	if sec == nil || sec.Values == nil {
		return ""
	}
	return sec.Values[key]
}

func resolvePath(rawPath, configDir, homeDir string) string {
	p := strings.TrimSpace(rawPath)
	if p == "" {
		return ""
	}
	if p == "~" {
		return filepath.Clean(homeDir)
	}
	if strings.HasPrefix(p, "~/") {
		return filepath.Join(homeDir, p[2:])
	}
	if !filepath.IsAbs(p) {
		return filepath.Join(configDir, p)
	}
	return filepath.Clean(p)
}

func joinPlatform(base, platform string) string {
	if platform == "" {
		return base
	}
	return filepath.Join(base, platform)
}

func splitLines(s string) []string {
	if s == "" {
		return nil
	}
	normalized := strings.ReplaceAll(s, "\r\n", "\n")
	lines := strings.Split(normalized, "\n")
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	return lines
}

func isCommentLine(trimmed string) bool {
	return strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, ";")
}

func parseSectionHeader(trimmed string) (string, bool) {
	if !strings.HasPrefix(trimmed, "[") {
		return "", false
	}
	end := strings.IndexByte(trimmed, ']')
	if end <= 1 {
		return "", false
	}
	rest := strings.TrimSpace(trimmed[end+1:])
	if rest != "" && !isCommentLine(rest) {
		return "", false
	}
	name := strings.TrimSpace(trimmed[1:end])
	if name == "" {
		return "", false
	}
	return name, true
}

type parsedKV struct {
	leading  string
	key      string
	value    string
	trailing string
}

func parseKeyValueLine(line string) (parsedKV, bool) {
	eqIdx := strings.IndexByte(line, '=')
	if eqIdx <= 0 {
		return parsedKV{}, false
	}
	left := line[:eqIdx]
	leadingLen := len(left) - len(strings.TrimLeft(left, " \t"))
	leading := left[:leadingLen]
	key := strings.TrimSpace(left)
	if key == "" {
		return parsedKV{}, false
	}

	rawVal := line[eqIdx+1:]
	val, trailing := parseINIValue(rawVal)
	return parsedKV{
		leading:  leading,
		key:      key,
		value:    val,
		trailing: trailing,
	}, true
}

func parseINIValue(raw string) (string, string) {
	trimmedLeft := strings.TrimLeft(raw, " \t")
	if trimmedLeft == "" {
		return "", ""
	}
	quote := trimmedLeft[0]
	if quote == '"' || quote == '\'' {
		var b strings.Builder
		i := 1
		for i < len(trimmedLeft) {
			ch := trimmedLeft[i]
			if quote == '"' && ch == '\\' && i+1 < len(trimmedLeft) {
				next := trimmedLeft[i+1]
				if next == '\\' || next == '"' {
					b.WriteByte(next)
					i += 2
					continue
				}
			}
			if ch == quote {
				rest := trimmedLeft[i+1:]
				restTrimmed := strings.TrimLeft(rest, " \t")
				if restTrimmed == "" || isCommentLine(restTrimmed) {
					return b.String(), rest
				}
				return b.String(), ""
			}
			b.WriteByte(ch)
			i++
		}
		return b.String(), ""
	}

	// Unquoted value: check for inline comment preceded by whitespace.
	for i := 0; i < len(trimmedLeft); i++ {
		if (trimmedLeft[i] == '#' || trimmedLeft[i] == ';') && i > 0 && (trimmedLeft[i-1] == ' ' || trimmedLeft[i-1] == '\t') {
			valPart := trimmedLeft[:i]
			valTrimmed := strings.TrimRight(valPart, " \t")
			trailing := trimmedLeft[len(valTrimmed):]
			return valTrimmed, trailing
		}
	}
	return strings.TrimSpace(trimmedLeft), ""
}

func quoteINIValue(v string) string {
	escaped := strings.ReplaceAll(v, `\`, `\\`)
	escaped = strings.ReplaceAll(escaped, `"`, `\"`)
	return `"` + escaped + `"`
}

func sortedKeys(m map[string]string) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
