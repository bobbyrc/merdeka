package runner

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// JobRequest describes the parameters for a Skyscraper invocation.
type JobRequest struct {
	Mode           string   `json:"mode"` // "scrape" | "generate" | "cache"
	Platform       string   `json:"platform"`
	Scraper        string   `json:"scraper,omitempty"`
	Frontend       string   `json:"frontend,omitempty"`
	ConfigPath     string   `json:"configPath,omitempty"`
	ArtworkPath    string   `json:"artworkPath,omitempty"`
	InputFolder    string   `json:"inputFolder,omitempty"`
	GameListFolder string   `json:"gameListFolder,omitempty"`
	MediaFolder    string   `json:"mediaFolder,omitempty"`
	CacheFolder    string   `json:"cacheFolder,omitempty"`
	FrontendExtra  string   `json:"frontendExtra,omitempty"`
	UserCreds      string   `json:"userCreds,omitempty"`
	Threads        int      `json:"threads,omitempty"`
	MinMatch       int      `json:"minMatch,omitempty"`
	MaxLength      int      `json:"maxLength,omitempty"`
	MaxFails       int      `json:"maxFails,omitempty"`
	Verbosity      int      `json:"verbosity,omitempty"`
	Region         string   `json:"region,omitempty"`
	Lang           string   `json:"lang,omitempty"`
	AddExt         string   `json:"addExt,omitempty"`
	StartAt        string   `json:"startAt,omitempty"`
	EndAt          string   `json:"endAt,omitempty"`
	IncludePattern string   `json:"includePattern,omitempty"`
	ExcludePattern string   `json:"excludePattern,omitempty"`
	IncludeFrom    string   `json:"includeFrom,omitempty"`
	ExcludeFrom    string   `json:"excludeFrom,omitempty"`
	Query          string   `json:"query,omitempty"`
	SearchStem     string   `json:"searchStem,omitempty"`
	Refresh        bool     `json:"refresh,omitempty"`
	Flags          []string `json:"flags,omitempty"`
	CacheCommand   string   `json:"cacheCommand,omitempty"`
	ROMFiles       []string `json:"romFiles,omitempty"`
}

// BuildArgs validates req and constructs the Skyscraper CLI arguments alongside
// a shell-safe display string with credentials masked.
func BuildArgs(req JobRequest) (args []string, display string, err error) {
	switch req.Mode {
	case "scrape":
		if strings.TrimSpace(req.Platform) == "" {
			return nil, "", errors.New("platform is required for scrape mode")
		}
		if strings.TrimSpace(req.Scraper) == "" {
			return nil, "", errors.New("scraper is required for scrape mode")
		}
		args = append(args, "-p", req.Platform, "-s", req.Scraper)
	case "generate":
		if strings.TrimSpace(req.Platform) == "" {
			return nil, "", errors.New("platform is required for generate mode")
		}
		args = append(args, "-p", req.Platform)
	case "cache":
		if strings.TrimSpace(req.CacheCommand) == "" {
			return nil, "", errors.New("cacheCommand is required for cache mode")
		}
		args = append(args, "--cache", req.CacheCommand)
		if req.Platform != "" {
			args = append(args, "-p", req.Platform)
		}
	default:
		return nil, "", fmt.Errorf("invalid mode %q: must be scrape, generate, or cache", req.Mode)
	}

	stringFlags := []struct {
		flag string
		val  string
	}{
		{"-f", req.Frontend},
		{"-c", req.ConfigPath},
		{"-a", req.ArtworkPath},
		{"-i", req.InputFolder},
		{"-g", req.GameListFolder},
		{"-o", req.MediaFolder},
		{"-d", req.CacheFolder},
		{"-e", req.FrontendExtra},
		{"-u", req.UserCreds},
	}
	for _, sf := range stringFlags {
		if sf.val != "" {
			args = append(args, sf.flag, sf.val)
		}
	}

	intFlags := []struct {
		flag string
		val  int
	}{
		{"-t", req.Threads},
		{"-m", req.MinMatch},
		{"-l", req.MaxLength},
		{"--maxfails", req.MaxFails},
		{"--verbosity", req.Verbosity},
	}
	for _, inf := range intFlags {
		if inf.val > 0 {
			args = append(args, inf.flag, strconv.Itoa(inf.val))
		}
	}

	longStringFlags := []struct {
		flag string
		val  string
	}{
		{"--region", req.Region},
		{"--lang", req.Lang},
		{"--addext", req.AddExt},
		{"--startat", req.StartAt},
		{"--endat", req.EndAt},
		{"--includepattern", req.IncludePattern},
		{"--excludepattern", req.ExcludePattern},
		{"--includefrom", req.IncludeFrom},
		{"--excludefrom", req.ExcludeFrom},
		{"--query", req.Query},
		{"--searchstem", req.SearchStem},
	}
	for _, sf := range longStringFlags {
		if sf.val != "" {
			args = append(args, sf.flag, sf.val)
		}
	}

	if req.Refresh {
		args = append(args, "--refresh")
	}

	if len(req.Flags) > 0 {
		var cleanFlags []string
		for _, f := range req.Flags {
			if f != "" {
				cleanFlags = append(cleanFlags, f)
			}
		}
		if len(cleanFlags) > 0 {
			args = append(args, "--flags", strings.Join(cleanFlags, ","))
		}
	}

	for _, rom := range req.ROMFiles {
		if rom != "" {
			args = append(args, rom)
		}
	}

	display = formatDisplayCommand(args)
	return args, display, nil
}

func formatDisplayCommand(args []string) string {
	parts := make([]string, 0, len(args)+1)
	parts = append(parts, "Skyscraper")
	maskNext := false
	for _, arg := range args {
		if maskNext {
			parts = append(parts, "***")
			maskNext = false
			continue
		}
		if arg == "-u" {
			maskNext = true
		}
		parts = append(parts, shellQuote(arg))
	}
	return strings.Join(parts, " ")
}

func shellQuote(s string) string {
	if s == "" {
		return "''"
	}
	if isShellSafe(s) {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

func isShellSafe(s string) bool {
	for i := 0; i < len(s); i++ {
		c := s[i]
		isAlphaNum := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
		if isAlphaNum {
			continue
		}
		switch c {
		case '-', '_', '.', '/', ':', ',', '=', '+', '@':
			continue
		default:
			return false
		}
	}
	return true
}
