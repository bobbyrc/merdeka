package skyscraper

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestParseScreenScraperCheckOutput(t *testing.T) {
	tests := []struct {
		name           string
		output         string
		username       string
		wantValid      bool
		wantStatus     string
		wantThreads    int
		wantMsgContain string
	}{
		{
			name:           "valid with ANSI escapes",
			output:         "\x1b[1;32mSetting threads to 4 as allowed for your Screenscraper account.\x1b[0m\n",
			username:       "alice",
			wantValid:      true,
			wantStatus:     "valid",
			wantThreads:    4,
			wantMsgContain: "Login valid for alice (4 threads allowed)",
		},
		{
			name:           "valid single thread",
			output:         "Setting threads to 1 as allowed for your Screenscraper account.\n",
			username:       "bob",
			wantValid:      true,
			wantStatus:     "valid",
			wantThreads:    1,
			wantMsgContain: "Login valid for bob (1 thread allowed)",
		},
		{
			name:           "valid manual thread override plural",
			output:         "User is allowed 8 threads, but user has set thread value manually.\n",
			username:       "alice",
			wantValid:      true,
			wantStatus:     "valid",
			wantThreads:    8,
			wantMsgContain: "Login valid for alice (8 threads allowed)",
		},
		{
			name:           "valid manual thread override singular",
			output:         "User is allowed 1 thread, but user has set thread value manually.\n",
			username:       "alice",
			wantValid:      true,
			wantStatus:     "valid",
			wantThreads:    1,
			wantMsgContain: "Login valid for alice (1 thread allowed)",
		},
		{
			name:           "invalid credentials",
			output:         "\x1b[1;31mScreenScraper login error!\x1b[0m Please check username and password.\n",
			username:       "alice",
			wantValid:      false,
			wantStatus:     "invalid",
			wantThreads:    0,
			wantMsgContain: "Invalid ScreenScraper username or password",
		},
		{
			name:           "server overloaded",
			output:         "Received invalid / empty ScreenScraper server response, retrying...\n",
			username:       "alice",
			wantValid:      false,
			wantStatus:     "server_error",
			wantThreads:    0,
			wantMsgContain: "empty or overloaded response",
		},
		{
			name:           "unknown output",
			output:         "Fetching games for platform snes...\nDone.\n",
			username:       "alice",
			wantValid:      false,
			wantStatus:     "error",
			wantThreads:    0,
			wantMsgContain: "Could not verify ScreenScraper login",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := ParseScreenScraperCheckOutput(tc.output, tc.username)
			if got.Valid != tc.wantValid {
				t.Fatalf("Valid = %v, want %v (res=%+v)", got.Valid, tc.wantValid, got)
			}
			if got.Status != tc.wantStatus {
				t.Fatalf("Status = %q, want %q (res=%+v)", got.Status, tc.wantStatus, got)
			}
			if got.Username != tc.username {
				t.Fatalf("Username = %q, want %q", got.Username, tc.username)
			}
			if got.AllowedThreads != tc.wantThreads {
				t.Fatalf("AllowedThreads = %d, want %d", got.AllowedThreads, tc.wantThreads)
			}
			if !strings.Contains(got.Message, tc.wantMsgContain) {
				t.Fatalf("Message = %q, want containing %q", got.Message, tc.wantMsgContain)
			}
		})
	}
}

func TestVerifyScreenScraperLoginValidation(t *testing.T) {
	tmp := t.TempDir()
	nonExec := filepath.Join(tmp, "not-exec")
	if err := os.WriteFile(nonExec, []byte("#!/bin/sh\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	if res := VerifyScreenScraperLogin(context.Background(), "", "user:pass"); res.Valid || res.Status != "error" {
		t.Fatalf("empty binaryPath: got %+v, want status=error", res)
	}
	if res := VerifyScreenScraperLogin(context.Background(), nonExec, "user:pass"); res.Valid || res.Status != "error" {
		t.Fatalf("non-exec binaryPath: got %+v, want status=error", res)
	}

	fakeBin := filepath.Join(tmp, "fake-skyscraper")
	if err := os.WriteFile(fakeBin, []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	badCreds := []string{
		"",
		"   ",
		"nocolon",
		":nopass",
		"nouser:",
		"user:pass\n[other]",
		"user:pass\rfoo",
	}
	for _, creds := range badCreds {
		res := VerifyScreenScraperLogin(context.Background(), fakeBin, creds)
		if res.Valid || res.Status != "invalid" {
			t.Fatalf("creds %q: got %+v, want Valid=false Status=invalid", creds, res)
		}
	}
}

func TestVerifyScreenScraperLoginEndToEnd(t *testing.T) {
	writeFakeScript := func(t *testing.T, dir, output string, exitCode int) (binPath, argsFile, iniCopyFile, permFile, tmpDirFile string) {
		t.Helper()
		argsFile = filepath.Join(dir, "args.txt")
		iniCopyFile = filepath.Join(dir, "captured-config.ini")
		permFile = filepath.Join(dir, "perm.txt")
		tmpDirFile = filepath.Join(dir, "tmpdir.txt")
		binPath = filepath.Join(dir, "fake-skyscraper")

		script := `#!/bin/sh
set -eu
: > "` + argsFile + `"
ini_path=""
prev=""
for arg in "$@"; do
  printf '%s\n' "$arg" >> "` + argsFile + `"
  if [ "$prev" = "-c" ]; then
    ini_path="$arg"
  fi
  prev="$arg"
done
if [ -z "$ini_path" ] || [ ! -f "$ini_path" ]; then
  echo "missing -c config.ini" >&2
  exit 2
fi
cp "$ini_path" "` + iniCopyFile + `"
(stat -f '%Lp' "$ini_path" 2>/dev/null || stat -c '%a' "$ini_path") > "` + permFile + `"
dirname "$ini_path" > "` + tmpDirFile + `"
printf '%s\n' '` + output + `'
exit ` + string(rune('0'+exitCode)) + `
`
		if err := os.WriteFile(binPath, []byte(script), 0o755); err != nil {
			t.Fatal(err)
		}
		return binPath, argsFile, iniCopyFile, permFile, tmpDirFile
	}

	t.Run("valid login and temp cleanup", func(t *testing.T) {
		dir := t.TempDir()
		binPath, argsFile, iniCopyFile, permFile, tmpDirFile := writeFakeScript(
			t,
			dir,
			"Setting threads to 4 as allowed for your Screenscraper account.",
			0,
		)

		creds := `alice:pa"ss\word`
		res := VerifyScreenScraperLogin(context.Background(), binPath, "  "+creds+"  ")
		if !res.Valid || res.Status != "valid" || res.AllowedThreads != 4 || res.Username != "alice" {
			t.Fatalf("unexpected result: %+v", res)
		}

		argsBytes, err := os.ReadFile(argsFile)
		if err != nil {
			t.Fatal(err)
		}
		argsLines := strings.Split(strings.TrimSpace(string(argsBytes)), "\n")
		for _, a := range argsLines {
			if a == "-u" || strings.Contains(a, "word") || strings.Contains(a, "alice") {
				t.Fatalf("credentials or -u leaked in argv: %v", argsLines)
			}
		}

		permBytes, err := os.ReadFile(permFile)
		if err != nil {
			t.Fatal(err)
		}
		if gotPerm := strings.TrimSpace(string(permBytes)); gotPerm != "600" {
			t.Fatalf("config.ini permissions = %q, want 600", gotPerm)
		}

		iniBytes, err := os.ReadFile(iniCopyFile)
		if err != nil {
			t.Fatal(err)
		}
		iniText := string(iniBytes)
		wantIni := "[screenscraper]\nuserCreds=\"alice:pa\\\"ss\\\\word\"\n"
		if iniText != wantIni {
			t.Fatalf("config.ini content =\n%s\nwant:\n%s", iniText, wantIni)
		}

		tmpDirBytes, err := os.ReadFile(tmpDirFile)
		if err != nil {
			t.Fatal(err)
		}
		recordedTmpDir := strings.TrimSpace(string(tmpDirBytes))
		if recordedTmpDir == "" {
			t.Fatal("expected recorded temp dir path")
		}
		if _, err := os.Stat(recordedTmpDir); !os.IsNotExist(err) {
			t.Fatalf("expected temp dir %q to be removed, stat err = %v", recordedTmpDir, err)
		}
	})

	t.Run("invalid login output", func(t *testing.T) {
		dir := t.TempDir()
		binPath, _, _, _, tmpDirFile := writeFakeScript(
			t,
			dir,
			"ScreenScraper login error!",
			1,
		)

		res := VerifyScreenScraperLogin(context.Background(), binPath, "alice:wrongpass")
		if res.Valid || res.Status != "invalid" || res.Username != "alice" {
			t.Fatalf("unexpected result: %+v", res)
		}

		tmpDirBytes, err := os.ReadFile(tmpDirFile)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(strings.TrimSpace(string(tmpDirBytes))); !os.IsNotExist(err) {
			t.Fatalf("expected temp dir to be cleaned up, err = %v", err)
		}
	})

	t.Run("timeout returns server_error", func(t *testing.T) {
		dir := t.TempDir()
		binPath := filepath.Join(dir, "slow-skyscraper")
		if err := os.WriteFile(binPath, []byte("#!/bin/sh\nsleep 2\n"), 0o755); err != nil {
			t.Fatal(err)
		}

		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()

		res := VerifyScreenScraperLogin(ctx, binPath, "alice:secret")
		if res.Valid || res.Status != "server_error" {
			t.Fatalf("expected server_error on timeout, got %+v", res)
		}
		if !strings.Contains(res.Message, "Timed out") {
			t.Fatalf("expected timeout message, got %q", res.Message)
		}
	})
}
