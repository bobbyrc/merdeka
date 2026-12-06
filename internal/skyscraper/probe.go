package skyscraper

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

const probeCommandTimeout = 5 * time.Second

var (
	ansiEscapeRe       = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]`)
	buildInfoVersionRe = regexp.MustCompile(`(?im)^\s*skyscraper\s*:\s*([0-9][0-9A-Za-z._+-]*)`)
	semverRe           = regexp.MustCompile(`\b[0-9]+\.[0-9]+(?:\.[0-9]+(?:[.-][0-9A-Za-z]+)*)?\b`)
)

// Folders describes the resolved Skyscraper working directories.
type Folders struct {
	Config   string `json:"config"`
	Cache    string `json:"cache"`
	Import   string `json:"import"`
	Resource string `json:"resource"`
	Report   string `json:"report"`
	Log      string `json:"log"`
	IsXDG    bool   `json:"isXdg"`
}

// BinaryInfo holds metadata and folder resolution obtained by probing a
// Skyscraper executable.
type BinaryInfo struct {
	Path        string  `json:"path"`
	Found       bool    `json:"found"`
	Source      string  `json:"source"`                // "custom" | "bundled" | "system" | "none"
	BundledPath string  `json:"bundledPath,omitempty"` // path to bundled sidecar if present on disk
	Version     string  `json:"version"`
	BuildInfo   string  `json:"buildInfo"`
	ConfigInfo  string  `json:"configInfo"`
	Folders     Folders `json:"folders"`
	Error       string  `json:"error,omitempty"`
}

// FindBundledBinary locates a bundled Skyscraper sidecar executable relative to
// the running application bundle or local development workspace.
func FindBundledBinary() string {
	exePath, _ := os.Executable()
	cwd, _ := os.Getwd()
	return findBundledBinaryFrom(exePath, cwd, runtime.GOOS, runtime.GOARCH)
}

func findBundledBinaryFrom(exePath, cwd, goos, goarch string) string {
	var candidates []string

	if exePath != "" {
		exeDir := filepath.Dir(exePath)
		candidates = append(candidates,
			// macOS .app Resources
			filepath.Join(exeDir, "..", "Resources", "skyscraper", "Skyscraper.app", "Contents", "MacOS", "Skyscraper"),
			filepath.Join(exeDir, "..", "Resources", "skyscraper", "Skyscraper"),
			// Linux / flat bundle
			filepath.Join(exeDir, "skyscraper", "Skyscraper"),
			filepath.Join(exeDir, "skyscraper", "Skyscraper.AppImage"),
			filepath.Join(exeDir, "..", "lib", "merdeka", "skyscraper", "Skyscraper"),
			filepath.Join(exeDir, "..", "lib", "merdeka", "skyscraper", "Skyscraper.AppImage"),
		)
	}

	if cwd != "" && goos != "" && goarch != "" {
		sidecarDir := filepath.Join(cwd, "build", "sidecar", goos+"-"+goarch)
		candidates = append(candidates,
			filepath.Join(sidecarDir, "Skyscraper.app", "Contents", "MacOS", "Skyscraper"),
			filepath.Join(sidecarDir, "Skyscraper"),
			filepath.Join(sidecarDir, "Skyscraper.AppImage"),
		)
	}

	for _, cand := range candidates {
		if isExecutableFile(cand) {
			return cand
		}
	}
	return ""
}

// DetectBinary locates an executable Skyscraper binary. If configuredPath is
// non-empty and points to a regular executable file, it is returned directly.
// Otherwise bundled sidecar, PATH, and standard install locations are checked in order.
func DetectBinary(configuredPath string) string {
	path, _ := DetectBinaryWithSource(configuredPath)
	return path
}

// DetectBinaryWithSource locates an executable Skyscraper binary and reports
// where it was found: "custom", "bundled", "system", or "none".
func DetectBinaryWithSource(configuredPath string) (path string, source string) {
	if configuredPath != "" && isExecutableFile(configuredPath) {
		return configuredPath, "custom"
	}

	if bundled := FindBundledBinary(); bundled != "" {
		return bundled, "bundled"
	}

	for _, name := range []string{"Skyscraper", "skyscraper"} {
		if p, err := exec.LookPath(name); err == nil && isExecutableFile(p) {
			return p, "system"
		}
	}

	candidates := []string{
		"/opt/homebrew/bin/Skyscraper",
		"/usr/local/bin/Skyscraper",
		"/usr/bin/Skyscraper",
	}
	if homeDir, err := os.UserHomeDir(); err == nil && homeDir != "" {
		candidates = append(candidates,
			filepath.Join(homeDir, "bin", "Skyscraper"),
			filepath.Join(homeDir, ".local", "bin", "Skyscraper"),
		)
	}

	for _, cand := range candidates {
		if isExecutableFile(cand) {
			return cand, "system"
		}
	}
	return "", "none"
}

// ProbeBinary inspects the Skyscraper binary at binaryPath (or auto-detects it
// when binaryPath is empty) by running --version, --buildinfo, and --configinfo.
// Folders is always populated even when the binary cannot be found.
func ProbeBinary(ctx context.Context, binaryPath string) BinaryInfo {
	if ctx == nil {
		ctx = context.Background()
	}
	homeDir, _ := os.UserHomeDir()
	bundledPath := FindBundledBinary()

	var resolvedPath, source string
	if binaryPath != "" {
		resolvedPath = binaryPath
		if isExecutableFile(resolvedPath) {
			if bundledPath != "" && filepath.Clean(resolvedPath) == bundledPath {
				source = "bundled"
			} else {
				source = "custom"
			}
		} else {
			source = "none"
		}
	} else {
		resolvedPath, source = DetectBinaryWithSource("")
	}

	if resolvedPath == "" || !isExecutableFile(resolvedPath) {
		return BinaryInfo{
			Path:        resolvedPath,
			Found:       false,
			Source:      "none",
			BundledPath: bundledPath,
			Folders:     ResolveFolders("", homeDir),
			Error:       "Skyscraper binary not found",
		}
	}

	versionOut, versionErr := runProbeCommand(ctx, resolvedPath, "--version")
	buildInfoOut, _ := runProbeCommand(ctx, resolvedPath, "--buildinfo")
	configInfoOut, _ := runProbeCommand(ctx, resolvedPath, "--configinfo")

	buildInfo := strings.TrimSpace(stripANSI(buildInfoOut))
	configInfo := strings.TrimSpace(stripANSI(configInfoOut))
	version := extractVersion(versionOut, buildInfo)

	folders := ResolveFolders(configInfo, homeDir)
	if configInfo == "" && !folders.IsXDG && !pathExists(filepath.Join(homeDir, ".skyscraper")) && buildInfoMentionsXDG(buildInfo) {
		folders = xdgFolders(homeDir)
	}

	var errMsg string
	if versionErr != nil && version == "" {
		errMsg = versionErr.Error()
	}

	return BinaryInfo{
		Path:        resolvedPath,
		Found:       true,
		Source:      source,
		BundledPath: bundledPath,
		Version:     version,
		BuildInfo:   buildInfo,
		ConfigInfo:  configInfo,
		Folders:     folders,
		Error:       errMsg,
	}
}

// ResolveFolders resolves Skyscraper's working directories from `--configinfo`
// output, falling back to on-disk directory detection (~/.skyscraper legacy vs
// XDG base directories) when configInfoOutput is empty or yields no paths.
func ResolveFolders(configInfoOutput string, homeDir string) Folders {
	if homeDir == "" {
		homeDir, _ = os.UserHomeDir()
	}

	if parsed, ok := parseConfigInfoFolders(configInfoOutput, homeDir); ok {
		return parsed
	}

	if homeDir != "" && pathExists(filepath.Join(homeDir, ".skyscraper")) {
		return legacyFolders(homeDir)
	}

	if xdgCfg := xdgEnvDir("XDG_CONFIG_HOME"); xdgCfg != "" && pathExists(filepath.Join(xdgCfg, "skyscraper")) {
		return xdgFolders(homeDir)
	}
	if homeDir != "" && pathExists(filepath.Join(homeDir, ".config", "skyscraper")) {
		return xdgFolders(homeDir)
	}

	return legacyFolders(homeDir)
}

func runProbeCommand(ctx context.Context, binaryPath string, arg string) (string, error) {
	childCtx, cancel := context.WithTimeout(ctx, probeCommandTimeout)
	defer cancel()

	cmd := exec.CommandContext(childCtx, binaryPath, arg)
	cmd.Env = append(os.Environ(), "NO_COLOR=1")

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	err := cmd.Run()
	out := stdout.String()
	if strings.TrimSpace(out) == "" {
		out = stderr.String()
	}
	return out, err
}

func isExecutableFile(path string) bool {
	info, err := os.Stat(path)
	if err != nil {
		return false
	}
	if !info.Mode().IsRegular() {
		return false
	}
	return info.Mode().Perm()&0o111 != 0
}

func pathExists(path string) bool {
	if path == "" {
		return false
	}
	_, err := os.Stat(path)
	return err == nil
}

func stripANSI(s string) string {
	s = ansiEscapeRe.ReplaceAllString(s, "")
	return strings.ReplaceAll(s, "\r", "")
}

func extractVersion(versionRaw string, buildInfo string) string {
	if m := buildInfoVersionRe.FindStringSubmatch(buildInfo); len(m) == 2 {
		return strings.TrimSpace(m[1])
	}
	cleaned := stripANSI(versionRaw)
	if m := semverRe.FindString(cleaned); m != "" {
		return m
	}
	for _, line := range strings.Split(cleaned, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func buildInfoMentionsXDG(buildInfo string) bool {
	if buildInfo == "" {
		return false
	}
	lower := strings.ToLower(buildInfo)
	if !strings.Contains(lower, "xdg") {
		return false
	}
	for _, neg := range []string{"-xdg", "no xdg", "xdg=off", "xdg: off", "xdg=false", "xdg: false", "xdg=0", "xdg: disabled", "xdg disabled"} {
		if strings.Contains(lower, neg) {
			return false
		}
	}
	return true
}

func parseConfigInfoFolders(output string, homeDir string) (Folders, bool) {
	cleaned := strings.TrimSpace(stripANSI(output))
	if cleaned == "" {
		return Folders{}, false
	}

	var f Folders
	var configIniFallback string
	var anyParsed bool
	var xdgExplicit bool
	var xdgVal bool

	for _, line := range strings.Split(cleaned, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}

		key, val, ok := splitKeyValue(line)
		if !ok {
			continue
		}
		normKey := strings.ToLower(strings.TrimSpace(key))
		val = expandHome(strings.Trim(strings.TrimSpace(val), `"'`), homeDir)

		switch {
		case strings.Contains(normKey, "xdg"):
			if b, ok := parseBoolValue(val); ok {
				xdgExplicit = true
				xdgVal = b
			}
		case strings.Contains(normKey, "config.ini") || strings.Contains(normKey, "configini"):
			if val != "" {
				configIniFallback = filepath.Dir(val)
				anyParsed = true
			}
		case strings.Contains(normKey, "config") && !strings.Contains(normKey, "configinfo"):
			if val != "" {
				if strings.HasSuffix(strings.ToLower(val), ".ini") {
					if f.Config == "" {
						configIniFallback = filepath.Dir(val)
						anyParsed = true
					}
				} else {
					f.Config = val
					anyParsed = true
				}
			}
		case strings.Contains(normKey, "cache"):
			if val != "" {
				f.Cache = val
				anyParsed = true
			}
		case strings.Contains(normKey, "import"):
			if val != "" {
				f.Import = val
				anyParsed = true
			}
		case strings.Contains(normKey, "resource"):
			if val != "" {
				f.Resource = val
				anyParsed = true
			}
		case strings.Contains(normKey, "report"):
			if val != "" {
				f.Report = val
				anyParsed = true
			}
		case strings.Contains(normKey, "log"):
			if val != "" {
				f.Log = val
				anyParsed = true
			}
		}
	}

	if f.Config == "" && configIniFallback != "" {
		f.Config = configIniFallback
	}

	if !anyParsed {
		return Folders{}, false
	}

	if xdgExplicit {
		f.IsXDG = xdgVal
	} else {
		f.IsXDG = looksLikeXDG(f)
	}

	var defaults Folders
	if f.IsXDG {
		defaults = xdgFolders(homeDir)
	} else if f.Config != "" && filepath.Base(f.Config) == ".skyscraper" {
		defaults = legacyFoldersFromBase(f.Config)
	} else {
		defaults = legacyFolders(homeDir)
	}

	if f.Config == "" {
		f.Config = defaults.Config
	}
	if f.Cache == "" {
		f.Cache = defaults.Cache
	}
	if f.Import == "" {
		f.Import = defaults.Import
	}
	if f.Resource == "" {
		f.Resource = defaults.Resource
	}
	if f.Report == "" {
		f.Report = defaults.Report
	}
	if f.Log == "" {
		f.Log = defaults.Log
	}

	return f, true
}

func splitKeyValue(line string) (string, string, bool) {
	colonIdx := strings.IndexByte(line, ':')
	eqIdx := strings.IndexByte(line, '=')

	switch {
	case colonIdx >= 0 && (eqIdx < 0 || colonIdx < eqIdx):
		return line[:colonIdx], line[colonIdx+1:], true
	case eqIdx >= 0:
		return line[:eqIdx], line[eqIdx+1:], true
	default:
		return "", "", false
	}
}

func parseBoolValue(val string) (bool, bool) {
	switch strings.ToLower(strings.TrimSpace(val)) {
	case "true", "yes", "1", "on", "enabled":
		return true, true
	case "false", "no", "0", "off", "disabled":
		return false, true
	default:
		return false, false
	}
}

func expandHome(p string, homeDir string) string {
	if homeDir == "" {
		return p
	}
	if p == "~" {
		return homeDir
	}
	if strings.HasPrefix(p, "~/") {
		return filepath.Join(homeDir, p[2:])
	}
	return p
}

func looksLikeXDG(f Folders) bool {
	paths := []string{f.Config, f.Cache, f.Import, f.Resource, f.Report, f.Log}
	markers := []string{
		filepath.Join(".config", "skyscraper"),
		filepath.Join(".cache", "skyscraper"),
		filepath.Join(".local", "share", "skyscraper"),
		filepath.Join(".local", "state", "skyscraper"),
	}
	xdgRoots := []string{
		xdgEnvDir("XDG_CONFIG_HOME"),
		xdgEnvDir("XDG_CACHE_HOME"),
		xdgEnvDir("XDG_DATA_HOME"),
		xdgEnvDir("XDG_STATE_HOME"),
	}

	for _, p := range paths {
		if p == "" {
			continue
		}
		clean := filepath.Clean(p)
		for _, m := range markers {
			if strings.Contains(clean, m) {
				return true
			}
		}
		for _, root := range xdgRoots {
			if root != "" && (clean == filepath.Join(root, "skyscraper") || strings.HasPrefix(clean, filepath.Join(root, "skyscraper")+string(filepath.Separator))) {
				return true
			}
		}
	}
	return false
}

func xdgEnvDir(envVar string) string {
	val := os.Getenv(envVar)
	if val != "" && filepath.IsAbs(val) {
		return filepath.Clean(val)
	}
	return ""
}

func legacyFolders(homeDir string) Folders {
	return legacyFoldersFromBase(filepath.Join(homeDir, ".skyscraper"))
}

func legacyFoldersFromBase(base string) Folders {
	return Folders{
		Config:   base,
		Cache:    filepath.Join(base, "cache"),
		Import:   filepath.Join(base, "import"),
		Resource: filepath.Join(base, "resources"),
		Report:   filepath.Join(base, "reports"),
		Log:      base,
		IsXDG:    false,
	}
}

func xdgFolders(homeDir string) Folders {
	cfgBase := xdgEnvDir("XDG_CONFIG_HOME")
	if cfgBase == "" {
		cfgBase = filepath.Join(homeDir, ".config")
	}
	cacheBase := xdgEnvDir("XDG_CACHE_HOME")
	if cacheBase == "" {
		cacheBase = filepath.Join(homeDir, ".cache")
	}
	dataBase := xdgEnvDir("XDG_DATA_HOME")
	if dataBase == "" {
		dataBase = filepath.Join(homeDir, ".local", "share")
	}
	stateBase := xdgEnvDir("XDG_STATE_HOME")
	if stateBase == "" {
		stateBase = filepath.Join(homeDir, ".local", "state")
	}

	return Folders{
		Config:   filepath.Join(cfgBase, "skyscraper"),
		Cache:    filepath.Join(cacheBase, "skyscraper"),
		Import:   filepath.Join(dataBase, "skyscraper", "import"),
		Resource: filepath.Join(dataBase, "skyscraper", "resources"),
		Report:   filepath.Join(stateBase, "skyscraper", "reports"),
		Log:      filepath.Join(stateBase, "skyscraper"),
		IsXDG:    true,
	}
}
