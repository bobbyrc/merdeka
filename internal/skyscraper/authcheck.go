package skyscraper

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const authCheckTimeout = 15 * time.Second

var (
	ssValidThreadsRe  = regexp.MustCompile(`(?i)Setting threads to (\d+) as allowed for your Screenscraper account`)
	ssManualThreadsRe = regexp.MustCompile(`(?i)User is allowed (\d+) threads?, but user has set thread value manually`)
	ssLoginErrRe      = regexp.MustCompile(`(?i)ScreenScraper login error`)
	ssServerErrRe     = regexp.MustCompile(`(?i)Received invalid / empty ScreenScraper server response`)
)

// ScreenScraperCheckResult describes the outcome of verifying ScreenScraper
// credentials via Skyscraper.
type ScreenScraperCheckResult struct {
	Valid          bool   `json:"valid"`
	Status         string `json:"status"` // "valid" | "invalid" | "server_error" | "error"
	Username       string `json:"username,omitempty"`
	AllowedThreads int    `json:"allowedThreads,omitempty"`
	Message        string `json:"message"`
}

// VerifyScreenScraperLogin runs the Skyscraper binary against an isolated
// temporary workspace and config.ini to verify ScreenScraper credentials
// without exposing credentials in command-line arguments.
func VerifyScreenScraperLogin(ctx context.Context, binaryPath string, creds string) ScreenScraperCheckResult {
	if ctx == nil {
		ctx = context.Background()
	}

	if binaryPath == "" || !isExecutableFile(binaryPath) {
		return ScreenScraperCheckResult{
			Valid:   false,
			Status:  "error",
			Message: "Skyscraper binary not found",
		}
	}

	creds = strings.TrimSpace(creds)
	if strings.ContainsAny(creds, "\r\n") {
		return ScreenScraperCheckResult{
			Valid:   false,
			Status:  "invalid",
			Message: "Credentials must be in username:password format",
		}
	}
	idx := strings.IndexByte(creds, ':')
	if idx <= 0 || idx == len(creds)-1 {
		return ScreenScraperCheckResult{
			Valid:   false,
			Status:  "invalid",
			Message: "Credentials must be in username:password format",
		}
	}
	username := creds[:idx]

	tmpDir, err := os.MkdirTemp("", "merdeka-ss-check-*")
	if err != nil {
		return ScreenScraperCheckResult{
			Valid:    false,
			Status:   "error",
			Username: username,
			Message:  "Failed to create temporary workspace",
		}
	}
	defer os.RemoveAll(tmpDir)

	if err := os.Chmod(tmpDir, 0o700); err != nil {
		return ScreenScraperCheckResult{
			Valid:    false,
			Status:   "error",
			Username: username,
			Message:  "Failed to secure temporary workspace",
		}
	}

	romsDir := filepath.Join(tmpDir, "roms")
	cacheDir := filepath.Join(tmpDir, "cache")
	if err := os.Mkdir(romsDir, 0o700); err != nil {
		return ScreenScraperCheckResult{
			Valid:    false,
			Status:   "error",
			Username: username,
			Message:  "Failed to create temporary workspace",
		}
	}
	if err := os.Mkdir(cacheDir, 0o700); err != nil {
		return ScreenScraperCheckResult{
			Valid:    false,
			Status:   "error",
			Username: username,
			Message:  "Failed to create temporary workspace",
		}
	}

	iniPath := filepath.Join(tmpDir, "config.ini")
	escapedCreds := strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(creds)
	iniContent := fmt.Sprintf("[screenscraper]\nuserCreds=\"%s\"\n", escapedCreds)
	if err := os.WriteFile(iniPath, []byte(iniContent), 0o600); err != nil {
		return ScreenScraperCheckResult{
			Valid:    false,
			Status:   "error",
			Username: username,
			Message:  "Failed to write temporary configuration",
		}
	}

	childCtx, cancel := context.WithTimeout(ctx, authCheckTimeout)
	defer cancel()

	cmd := exec.CommandContext(
		childCtx,
		binaryPath,
		"-p", "snes",
		"-s", "screenscraper",
		"-c", iniPath,
		"-i", romsDir,
		"-d", cacheDir,
		"--flags", "unattend,nohints",
	)
	cmd.Env = append(os.Environ(), "NO_COLOR=1")

	outBytes, _ := cmd.CombinedOutput()
	res := ParseScreenScraperCheckOutput(string(outBytes), username)
	if res.Status == "error" && childCtx.Err() == context.DeadlineExceeded {
		return ScreenScraperCheckResult{
			Valid:    false,
			Status:   "server_error",
			Username: username,
			Message:  "Timed out contacting ScreenScraper",
		}
	}
	return res
}

// ParseScreenScraperCheckOutput parses Skyscraper output for ScreenScraper
// authentication status after stripping ANSI escape sequences.
func ParseScreenScraperCheckOutput(output string, username string) ScreenScraperCheckResult {
	cleaned := stripANSI(output)

	if m := ssValidThreadsRe.FindStringSubmatch(cleaned); len(m) == 2 {
		if n, err := strconv.Atoi(m[1]); err == nil {
			return validScreenScraperResult(username, n)
		}
	}

	if m := ssManualThreadsRe.FindStringSubmatch(cleaned); len(m) == 2 {
		if n, err := strconv.Atoi(m[1]); err == nil {
			return validScreenScraperResult(username, n)
		}
	}

	if ssLoginErrRe.MatchString(cleaned) {
		return ScreenScraperCheckResult{
			Valid:    false,
			Status:   "invalid",
			Username: username,
			Message:  "Invalid ScreenScraper username or password",
		}
	}

	if ssServerErrRe.MatchString(cleaned) {
		return ScreenScraperCheckResult{
			Valid:    false,
			Status:   "server_error",
			Username: username,
			Message:  "ScreenScraper server returned an empty or overloaded response — please try again shortly",
		}
	}

	return ScreenScraperCheckResult{
		Valid:    false,
		Status:   "error",
		Username: username,
		Message:  "Could not verify ScreenScraper login",
	}
}

func validScreenScraperResult(username string, threads int) ScreenScraperCheckResult {
	threadWord := "threads"
	if threads == 1 {
		threadWord = "thread"
	}
	return ScreenScraperCheckResult{
		Valid:          true,
		Status:         "valid",
		Username:       username,
		AllowedThreads: threads,
		Message:        fmt.Sprintf("Login valid for %s (%d %s allowed)", username, threads, threadWord),
	}
}
