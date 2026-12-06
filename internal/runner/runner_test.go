package runner

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestBuildArgsModesAndValidation(t *testing.T) {
	tests := []struct {
		name     string
		req      JobRequest
		wantArgs []string
		wantErr  bool
	}{
		{
			name: "scrape basic",
			req: JobRequest{
				Mode:     "scrape",
				Platform: "snes",
				Scraper:  "screenscraper",
			},
			wantArgs: []string{"-p", "snes", "-s", "screenscraper"},
		},
		{
			name: "scrape missing platform",
			req: JobRequest{
				Mode:    "scrape",
				Scraper: "screenscraper",
			},
			wantErr: true,
		},
		{
			name: "scrape missing scraper",
			req: JobRequest{
				Mode:     "scrape",
				Platform: "snes",
			},
			wantErr: true,
		},
		{
			name: "generate ignores scraper",
			req: JobRequest{
				Mode:     "generate",
				Platform: "megadrive",
				Scraper:  "screenscraper",
				Frontend: "emulationstation",
			},
			wantArgs: []string{"-p", "megadrive", "-f", "emulationstation"},
		},
		{
			name: "generate missing platform",
			req: JobRequest{
				Mode: "generate",
			},
			wantErr: true,
		},
		{
			name: "cache with platform",
			req: JobRequest{
				Mode:         "cache",
				Platform:     "nes",
				CacheCommand: "purge:m=screenscraper",
			},
			wantArgs: []string{"--cache", "purge:m=screenscraper", "-p", "nes"},
		},
		{
			name: "cache without platform",
			req: JobRequest{
				Mode:         "cache",
				CacheCommand: "vacuum",
			},
			wantArgs: []string{"--cache", "vacuum"},
		},
		{
			name: "cache missing command",
			req: JobRequest{
				Mode:     "cache",
				Platform: "nes",
			},
			wantErr: true,
		},
		{
			name: "invalid mode",
			req: JobRequest{
				Mode: "unknown",
			},
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			args, display, err := BuildArgs(tc.req)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got args=%v display=%q", args, display)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if !reflect.DeepEqual(args, tc.wantArgs) {
				t.Fatalf("args = %v, want %v", args, tc.wantArgs)
			}
			if !strings.HasPrefix(display, "Skyscraper ") {
				t.Fatalf("display %q does not start with Skyscraper", display)
			}
		})
	}
}

func TestBuildArgsAllFlagsAndCredentialMasking(t *testing.T) {
	secret := "myuser:s3cr3t pass!"
	req := JobRequest{
		Mode:           "scrape",
		Platform:       "snes",
		Scraper:        "screenscraper",
		Frontend:       "emulationstation",
		ConfigPath:     "/tmp/my config/config.ini",
		ArtworkPath:    "/tmp/artwork.xml",
		InputFolder:    "/roms/snes",
		GameListFolder: "/gamelists/snes",
		MediaFolder:    "/media/snes",
		CacheFolder:    "/cache/snes",
		FrontendExtra:  "/extra",
		UserCreds:      secret,
		Threads:        4,
		MinMatch:       65,
		MaxLength:      1000,
		MaxFails:       10,
		Verbosity:      2,
		Region:         "us",
		Lang:           "en",
		AddExt:         "*.sfc",
		StartAt:        "Chrono",
		EndAt:          "Zelda",
		IncludePattern: "*Mario*",
		ExcludePattern: "*Demo*",
		IncludeFrom:    "/tmp/include.txt",
		ExcludeFrom:    "/tmp/exclude.txt",
		Query:          "Super Mario World",
		SearchStem:     "Mario",
		Refresh:        true,
		Flags:          []string{"interactive", "unattend", "nohints"},
		ROMFiles:       []string{"/roms/snes/Super Mario World (USA).sfc", "/roms/snes/Link's Awakening.sfc"},
	}

	args, display, err := BuildArgs(req)
	if err != nil {
		t.Fatalf("BuildArgs failed: %v", err)
	}

	wantArgs := []string{
		"-p", "snes",
		"-s", "screenscraper",
		"-f", "emulationstation",
		"-c", "/tmp/my config/config.ini",
		"-a", "/tmp/artwork.xml",
		"-i", "/roms/snes",
		"-g", "/gamelists/snes",
		"-o", "/media/snes",
		"-d", "/cache/snes",
		"-e", "/extra",
		"-u", secret,
		"-t", "4",
		"-m", "65",
		"-l", "1000",
		"--maxfails", "10",
		"--verbosity", "2",
		"--region", "us",
		"--lang", "en",
		"--addext", "*.sfc",
		"--startat", "Chrono",
		"--endat", "Zelda",
		"--includepattern", "*Mario*",
		"--excludepattern", "*Demo*",
		"--includefrom", "/tmp/include.txt",
		"--excludefrom", "/tmp/exclude.txt",
		"--query", "Super Mario World",
		"--searchstem", "Mario",
		"--refresh",
		"--flags", "interactive,unattend,nohints",
		"/roms/snes/Super Mario World (USA).sfc",
		"/roms/snes/Link's Awakening.sfc",
	}
	if !reflect.DeepEqual(args, wantArgs) {
		t.Fatalf("args mismatch:\n got: %#v\nwant: %#v", args, wantArgs)
	}

	if strings.Contains(display, secret) || strings.Contains(display, "myuser") || strings.Contains(display, "s3cr3t") {
		t.Fatalf("display leaked credentials: %s", display)
	}
	if !strings.Contains(display, "-u ***") {
		t.Fatalf("display missing masked -u ***: %s", display)
	}
	if !strings.Contains(display, `'/tmp/my config/config.ini'`) {
		t.Fatalf("display should shell-quote paths with spaces: %s", display)
	}
	if !strings.Contains(display, `'/roms/snes/Link'\''s Awakening.sfc'`) {
		t.Fatalf("display should shell-escape single quotes: %s", display)
	}
}

func TestParserProgressAndSummary(t *testing.T) {
	p := NewParser("scrape")

	sample := strings.Join([]string{
		"\x1b[1;34mStarting scraping run on 42 files using 4 threads!\x1b[0m\r",
		"---- Game 'The Legend of Zelda: Link's Awakening' found! :) ----\r",
		"#1/42, (1/0)",
		"Elapsed time   : 00:00:12",
		"Est. time left : 00:08:12",
		"'screenscraper' requests remaining: 9854",
		"---- Game 'Unknown Homebrew' not found :( ----",
		"#2/42, (1/1)",
		"---- Skipping game 'Already Cached' since it's already in cache ----",
		"#3/42 (T2)",
		"Total completion time: 00:00:45",
		"Average search match: 94%",
		"Average entry completeness: 88%",
		"Total number of games: 42",
		"Successfully processed games: 40",
		"Skipped games: 2 (Filenames saved to '/tmp/skipped.txt')",
		"",
	}, "\n")

	events := p.Feed([]byte(sample))
	if len(events) == 0 {
		t.Fatal("expected parse events")
	}

	var logs []string
	var lastProg Progress
	for _, ev := range events {
		if ev.LogLine != nil {
			logs = append(logs, *ev.LogLine)
		}
		if ev.Progress != nil {
			lastProg = *ev.Progress
		}
	}

	if len(logs) == 0 || strings.Contains(logs[0], "\x1b") || strings.Contains(logs[0], "\r") {
		t.Fatalf("ANSI or CR not stripped from first log line: %q", logs[0])
	}

	if lastProg.Phase != "scraping" {
		t.Fatalf("Phase = %q, want scraping", lastProg.Phase)
	}
	if lastProg.Current != 3 || lastProg.Total != 42 || lastProg.Found != 1 || lastProg.NotFound != 1 {
		t.Fatalf("unexpected progress counts: %+v", lastProg)
	}
	if lastProg.CurrentGame != "Already Cached" {
		t.Fatalf("CurrentGame = %q, want Already Cached", lastProg.CurrentGame)
	}
	if lastProg.Elapsed != "00:00:12" || lastProg.ETA != "00:08:12" {
		t.Fatalf("unexpected elapsed/eta: %+v", lastProg)
	}
	if lastProg.RequestsRemaining == nil || *lastProg.RequestsRemaining != 9854 {
		t.Fatalf("RequestsRemaining = %v, want 9854", lastProg.RequestsRemaining)
	}

	sum := p.Summary()
	if sum == nil {
		t.Fatal("expected non-nil Summary")
	}
	if sum.TotalGames != 42 || sum.Processed != 40 || sum.Skipped != 2 {
		t.Fatalf("unexpected summary counts: %+v", *sum)
	}
	if sum.AvgMatch != "94%" || sum.AvgCompleteness != "88%" || sum.CompletionTime != "00:00:45" || sum.SkippedFile != "/tmp/skipped.txt" {
		t.Fatalf("unexpected summary fields: %+v", *sum)
	}
}

func TestParserInteractiveMatchAndConfirmPrompts(t *testing.T) {
	p := NewParser("scrape")

	chunk1 := strings.Join([]string{
		"Potential entries for 'Super Mario World':",
		"1: Title:    'Super Mario World' <-- Skyscraper's choice",
		"   Platform: 'Super Nintendo (SNES)'",
		"   Release date: '1990-11-21', Publisher: 'Nintendo'",
		"2: Title:    'Super Mario World 2: Yoshi's Island'",
		"   Platform: 'Super Nintendo (SNES)'",
		"   Release date: '1995-08-05'",
		"Please choose the preferred entry (Or press enter to pick Skyscraper's choice): ",
	}, "\n")

	events := p.Feed([]byte(chunk1))
	var prompts []Prompt
	for _, ev := range events {
		if ev.Prompt != nil {
			prompts = append(prompts, *ev.Prompt)
		}
	}
	if len(prompts) != 1 {
		t.Fatalf("got %d prompts, want 1", len(prompts))
	}
	pr := prompts[0]
	if pr.Kind != "match" || pr.CompareTitle != "Super Mario World" {
		t.Fatalf("unexpected prompt header: %+v", pr)
	}
	if len(pr.Candidates) != 2 {
		t.Fatalf("got %d candidates, want 2", len(pr.Candidates))
	}
	if pr.Candidates[0].Index != 1 || pr.Candidates[0].Title != "Super Mario World" || !pr.Candidates[0].Suggested || pr.Candidates[0].Publisher != "Nintendo" || pr.Candidates[0].ReleaseDate != "1990-11-21" {
		t.Fatalf("unexpected candidate 0: %+v", pr.Candidates[0])
	}
	if pr.Candidates[1].Index != 2 || pr.Candidates[1].Title != "Super Mario World 2: Yoshi's Island" || pr.Candidates[1].Suggested || pr.Candidates[1].Publisher != "" {
		t.Fatalf("unexpected candidate 1: %+v", pr.Candidates[1])
	}

	// Simulate PTY echoing user's "2\r\n" completing the partial prompt line; must NOT double-emit.
	echoEvents := p.Feed([]byte("2\r\n"))
	for _, ev := range echoEvents {
		if ev.Prompt != nil {
			t.Fatalf("unexpected duplicate prompt on echo: %+v", *ev.Prompt)
		}
	}

	// Confirm prompt split across two chunks without trailing newline.
	ev1 := p.Feed([]byte("'gamelist.xml' already exists, do you want to overwrite it (y/N"))
	for _, ev := range ev1 {
		if ev.Prompt != nil {
			t.Fatalf("unexpected premature confirm prompt: %+v", *ev.Prompt)
		}
	}
	ev2 := p.Feed([]byte(")? "))
	var confirmPrompts []Prompt
	for _, ev := range ev2 {
		if ev.Prompt != nil {
			confirmPrompts = append(confirmPrompts, *ev.Prompt)
		}
	}
	if len(confirmPrompts) != 1 {
		t.Fatalf("got %d confirm prompts, want 1", len(confirmPrompts))
	}
	if confirmPrompts[0].Kind != "confirm" || confirmPrompts[0].Question != "'gamelist.xml' already exists, do you want to overwrite it (y/N)?" {
		t.Fatalf("unexpected confirm prompt: %+v", confirmPrompts[0])
	}

	// Echoing "y\r\n" must not re-emit confirm prompt.
	echoConfirm := p.Feed([]byte("y\r\n"))
	for _, ev := range echoConfirm {
		if ev.Prompt != nil {
			t.Fatalf("unexpected duplicate confirm prompt on echo: %+v", *ev.Prompt)
		}
	}
}

func writeTestScript(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "fake-skyscraper.sh")
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body), 0o755); err != nil {
		t.Fatalf("write script: %v", err)
	}
	return path
}

func TestManagerPTYInteractiveMatchAndRespond(t *testing.T) {
	choiceFile := filepath.Join(t.TempDir(), "choice.txt")
	script := writeTestScript(t, `
printf "Starting scraping run on 1 files using 1 threads!\n"
printf "Potential entries for 'Sonic':\n"
printf "1: Title:    'Sonic 1' <-- Skyscraper's choice\n"
printf "   Platform: 'Mega Drive'\n"
printf "   Release date: '1991-06-23', Publisher: 'Sega'\n"
printf "2: Title:    'Sonic 2'\n"
printf "   Platform: 'Mega Drive'\n"
printf "   Release date: '1992-11-24', Publisher: 'Sega'\n"
printf "Please choose the preferred entry (Or press enter to pick Skyscraper's choice): "
IFS= read -r choice
printf "%s" "$choice" > "`+choiceFile+`"
printf "\n---- Game 'Sonic 2' found! :) ----\n"
printf "#1/1, (1/0)\n"
printf "Total completion time: 00:00:01\n"
printf "Total number of games: 1\n"
printf "Successfully processed games: 1\n"
printf "Skipped games: 0\n"
if [ "$choice" = "2" ]; then
  exit 0
fi
exit 2
`)

	var (
		mu             sync.Mutex
		promptReceived *Prompt
		promptCleared  bool
		finishedStatus *JobStatus
		logs           []string
	)
	promptCh := make(chan Prompt, 1)
	clearedCh := make(chan struct{}, 1)
	doneCh := make(chan JobStatus, 1)

	var mgr *Manager
	mgr = NewManager(Callbacks{
		OnLog: func(line string) {
			mu.Lock()
			logs = append(logs, line)
			mu.Unlock()
		},
		OnPrompt: func(p Prompt) {
			mu.Lock()
			cp := p
			promptReceived = &cp
			mu.Unlock()
			select {
			case promptCh <- p:
			default:
			}
		},
		OnPromptCleared: func() {
			mu.Lock()
			promptCleared = true
			mu.Unlock()
			select {
			case clearedCh <- struct{}{}:
			default:
			}
		},
		OnFinished: func(st JobStatus) {
			mu.Lock()
			cp := st
			finishedStatus = &cp
			mu.Unlock()
			doneCh <- st
		},
	})

	startStatus, err := mgr.Start(script, JobRequest{
		Mode:      "scrape",
		Platform:  "megadrive",
		Scraper:   "screenscraper",
		UserCreds: "secret-user:secret-pass",
	})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	if !startStatus.Running || startStatus.Progress.Phase != "starting" {
		t.Fatalf("unexpected start status: %+v", startStatus)
	}
	if strings.Contains(startStatus.CommandDisplay, "secret") {
		t.Fatalf("CommandDisplay leaked credentials: %s", startStatus.CommandDisplay)
	}

	select {
	case pr := <-promptCh:
		if pr.Kind != "match" || pr.CompareTitle != "Sonic" || len(pr.Candidates) != 2 {
			t.Fatalf("unexpected prompt: %+v", pr)
		}
		if !pr.Candidates[0].Suggested || pr.Candidates[1].Title != "Sonic 2" {
			t.Fatalf("unexpected candidates: %+v", pr.Candidates)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for OnPrompt")
	}

	st := mgr.Status()
	if st.ActivePrompt == nil || st.ActivePrompt.Kind != "match" {
		t.Fatalf("Status().ActivePrompt = %v, want match prompt", st.ActivePrompt)
	}

	if err := mgr.Respond("2"); err != nil {
		t.Fatalf("Respond failed: %v", err)
	}

	select {
	case <-clearedCh:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for OnPromptCleared")
	}

	var final JobStatus
	select {
	case final = <-doneCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for OnFinished")
	}

	if final.Running {
		t.Fatal("expected Running=false after finish")
	}
	if final.ExitCode == nil || *final.ExitCode != 0 {
		t.Fatalf("ExitCode = %v, want 0 (error=%q)", final.ExitCode, final.Error)
	}
	if final.Progress.Phase != "done" || final.Progress.Found != 1 {
		t.Fatalf("unexpected final progress: %+v", final.Progress)
	}
	if final.Summary == nil || final.Summary.Processed != 1 || final.Summary.TotalGames != 1 {
		t.Fatalf("unexpected summary: %+v", final.Summary)
	}

	gotChoice, err := os.ReadFile(choiceFile)
	if err != nil {
		t.Fatalf("read choiceFile: %v", err)
	}
	if string(gotChoice) != "2" {
		t.Fatalf("child received %q, want %q", string(gotChoice), "2")
	}

	mu.Lock()
	defer mu.Unlock()
	if promptReceived == nil || !promptCleared || finishedStatus == nil {
		t.Fatalf("missing lifecycle callbacks: prompt=%v cleared=%v finished=%v", promptReceived != nil, promptCleared, finishedStatus != nil)
	}
	if len(mgr.RecentLogs()) == 0 || len(logs) == 0 {
		t.Fatal("expected non-empty logs")
	}
}

func TestManagerPTYConfirmPrompt(t *testing.T) {
	script := writeTestScript(t, `
printf "'gamelist.xml' already exists, do you want to overwrite it (y/N)? "
IFS= read -r ans
if [ "$ans" = "y" ]; then
  printf "\nOverwriting\n"
  exit 0
fi
exit 1
`)

	promptCh := make(chan Prompt, 1)
	doneCh := make(chan JobStatus, 1)

	mgr := NewManager(Callbacks{
		OnPrompt: func(p Prompt) {
			promptCh <- p
		},
		OnFinished: func(st JobStatus) {
			doneCh <- st
		},
	})

	if _, err := mgr.Start(script, JobRequest{Mode: "generate", Platform: "snes"}); err != nil {
		t.Fatalf("Start failed: %v", err)
	}

	select {
	case pr := <-promptCh:
		if pr.Kind != "confirm" {
			t.Fatalf("Kind = %q, want confirm", pr.Kind)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for confirm prompt")
	}

	if err := mgr.Respond("y"); err != nil {
		t.Fatalf("Respond failed: %v", err)
	}

	select {
	case st := <-doneCh:
		if st.ExitCode == nil || *st.ExitCode != 0 {
			t.Fatalf("ExitCode = %v, want 0", st.ExitCode)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for OnFinished")
	}
}

func TestManagerCancelSIGINTAndSIGKILLEscalation(t *testing.T) {
	t.Run("SIGINT stops waiting script", func(t *testing.T) {
		script := writeTestScript(t, `
printf "waiting...\n"
IFS= read -r dummy
`)
		doneCh := make(chan JobStatus, 1)
		readyCh := make(chan struct{}, 1)
		mgr := NewManager(Callbacks{
			OnLog: func(line string) {
				if strings.Contains(line, "waiting...") {
					select {
					case readyCh <- struct{}{}:
					default:
					}
				}
			},
			OnFinished: func(st JobStatus) {
				doneCh <- st
			},
		})

		if _, err := mgr.Start(script, JobRequest{Mode: "cache", CacheCommand: "vacuum"}); err != nil {
			t.Fatalf("Start failed: %v", err)
		}

		select {
		case <-readyCh:
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for script output")
		}

		if err := mgr.Cancel(); err != nil {
			t.Fatalf("Cancel failed: %v", err)
		}

		select {
		case st := <-doneCh:
			if st.Running {
				t.Fatal("expected Running=false after Cancel")
			}
			if st.Progress.Phase != "done" {
				t.Fatalf("Phase = %q, want done", st.Progress.Phase)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for cancelled process to finish")
		}
	})

	t.Run("SIGKILL escalates when SIGINT ignored", func(t *testing.T) {
		script := writeTestScript(t, `
trap '' INT
printf "ignoring-int\n"
while true; do
  sleep 1
done
`)
		doneCh := make(chan JobStatus, 1)
		readyCh := make(chan struct{}, 1)
		mgr := NewManager(Callbacks{
			OnLog: func(line string) {
				if strings.Contains(line, "ignoring-int") {
					select {
					case readyCh <- struct{}{}:
					default:
					}
				}
			},
			OnFinished: func(st JobStatus) {
				doneCh <- st
			},
		})
		mgr.killTimeout = 150 * time.Millisecond

		if _, err := mgr.Start(script, JobRequest{Mode: "cache", CacheCommand: "vacuum"}); err != nil {
			t.Fatalf("Start failed: %v", err)
		}

		select {
		case <-readyCh:
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for script output")
		}

		if err := mgr.Cancel(); err != nil {
			t.Fatalf("Cancel failed: %v", err)
		}

		select {
		case st := <-doneCh:
			if st.Running {
				t.Fatal("expected Running=false after SIGKILL escalation")
			}
			if st.ExitCode == nil || *st.ExitCode == 0 {
				t.Fatalf("expected non-zero exit code after SIGKILL, got %v", st.ExitCode)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for SIGKILL escalation")
		}
	})
}

func TestManagerErrorsAndConcurrency(t *testing.T) {
	mgr := NewManager(Callbacks{})
	if err := mgr.Respond("1"); err == nil {
		t.Fatal("expected Respond error when no job is running")
	}

	script := writeTestScript(t, `
printf "hello\n"
IFS= read -r line
`)
	doneCh := make(chan JobStatus, 1)
	readyCh := make(chan struct{}, 1)
	mgr = NewManager(Callbacks{
		OnLog: func(line string) {
			if strings.Contains(line, "hello") {
				select {
				case readyCh <- struct{}{}:
				default:
				}
			}
		},
		OnFinished: func(st JobStatus) {
			doneCh <- st
		},
	})

	if _, err := mgr.Start(script, JobRequest{Mode: "scrape", Platform: "nes", Scraper: "localdb"}); err != nil {
		t.Fatalf("Start failed: %v", err)
	}

	select {
	case <-readyCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for output")
	}

	if _, err := mgr.Start(script, JobRequest{Mode: "scrape", Platform: "nes", Scraper: "localdb"}); err == nil {
		t.Fatal("expected error starting second concurrent job")
	}
	if err := mgr.Respond("x"); err == nil {
		t.Fatal("expected Respond error when no active prompt")
	}

	_ = mgr.Cancel()
	select {
	case <-doneCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for cleanup")
	}
}

func TestManagerCancelKillsGrandchildHoldingPTY(t *testing.T) {
	t.Run("grandchild inheriting stdout while parent ignores SIGINT", func(t *testing.T) {
		script := writeTestScript(t, `
trap '' INT
sleep 30 &
printf "ready\n"
wait
`)
		doneCh := make(chan JobStatus, 1)
		readyCh := make(chan struct{}, 1)
		mgr := NewManager(Callbacks{
			OnLog: func(line string) {
				if strings.Contains(line, "ready") {
					select {
					case readyCh <- struct{}{}:
					default:
					}
				}
			},
			OnFinished: func(st JobStatus) {
				doneCh <- st
			},
		})
		mgr.killTimeout = 150 * time.Millisecond

		if _, err := mgr.Start(script, JobRequest{Mode: "cache", CacheCommand: "vacuum"}); err != nil {
			t.Fatalf("Start failed: %v", err)
		}

		select {
		case <-readyCh:
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for script ready output")
		}

		start := time.Now()
		if err := mgr.Cancel(); err != nil {
			t.Fatalf("Cancel failed: %v", err)
		}

		select {
		case st := <-doneCh:
			if st.Running {
				t.Fatal("expected Running=false after Cancel")
			}
			if elapsed := time.Since(start); elapsed > 2*time.Second {
				t.Fatalf("Cancel took too long (%v); grandchild PTY fd likely leaked", elapsed)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for Cancel to terminate process group and grandchild")
		}
	})

	t.Run("grandchild holding slave PTY after parent exits", func(t *testing.T) {
		script := writeTestScript(t, `
trap '' INT
sleep 30 &
printf "detached\n"
`)
		doneCh := make(chan JobStatus, 1)
		readyCh := make(chan struct{}, 1)
		mgr := NewManager(Callbacks{
			OnLog: func(line string) {
				if strings.Contains(line, "detached") {
					select {
					case readyCh <- struct{}{}:
					default:
					}
				}
			},
			OnFinished: func(st JobStatus) {
				doneCh <- st
			},
		})
		mgr.killTimeout = 150 * time.Millisecond

		if _, err := mgr.Start(script, JobRequest{Mode: "cache", CacheCommand: "vacuum"}); err != nil {
			t.Fatalf("Start failed: %v", err)
		}

		select {
		case <-readyCh:
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for script output")
		}

		if err := mgr.Cancel(); err != nil {
			t.Fatalf("Cancel failed: %v", err)
		}

		select {
		case st := <-doneCh:
			if st.Running {
				t.Fatal("expected Running=false after Cancel")
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for runLoop to unblock when grandchild held slave PTY")
		}
	})
}

func TestManagerRespondEmitsPromptClearedBeforeNextPrompt(t *testing.T) {
	script := writeTestScript(t, `
printf "'first.xml' already exists, do you want to overwrite it (y/N)? "
IFS= read -r a1
printf "\n'second.xml' already exists, do you want to overwrite it (y/N)? "
IFS= read -r a2
printf "\nDone\n"
`)

	var (
		mu     sync.Mutex
		events []string
	)
	promptCh := make(chan Prompt, 2)
	doneCh := make(chan JobStatus, 1)

	mgr := NewManager(Callbacks{
		OnPrompt: func(p Prompt) {
			mu.Lock()
			events = append(events, "prompt:"+p.Question)
			mu.Unlock()
			promptCh <- p
		},
		OnPromptCleared: func() {
			mu.Lock()
			events = append(events, "cleared")
			mu.Unlock()
		},
		OnFinished: func(st JobStatus) {
			mu.Lock()
			events = append(events, "finished")
			mu.Unlock()
			doneCh <- st
		},
	})

	if _, err := mgr.Start(script, JobRequest{Mode: "generate", Platform: "snes"}); err != nil {
		t.Fatalf("Start failed: %v", err)
	}

	for i := 0; i < 2; i++ {
		select {
		case <-promptCh:
		case <-time.After(5 * time.Second):
			t.Fatalf("timed out waiting for prompt %d", i+1)
		}
		if err := mgr.Respond("y"); err != nil {
			t.Fatalf("Respond %d failed: %v", i+1, err)
		}
	}

	select {
	case st := <-doneCh:
		if st.ExitCode == nil || *st.ExitCode != 0 {
			t.Fatalf("ExitCode = %v, want 0", st.ExitCode)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for OnFinished")
	}

	mu.Lock()
	defer mu.Unlock()
	if len(events) != 5 {
		t.Fatalf("unexpected callback event count %d: %v", len(events), events)
	}
	if !strings.HasPrefix(events[0], "prompt:") || events[1] != "cleared" ||
		!strings.HasPrefix(events[2], "prompt:") || events[3] != "cleared" ||
		events[4] != "finished" {
		t.Fatalf("unexpected callback ordering: %v", events)
	}
}

func TestParserRichStatusTransitions(t *testing.T) {
	p := NewParser("scrape")
	initProg := p.Progress()
	if initProg.Phase != "starting" || initProg.StatusDetail != "Starting Skyscraper..." {
		t.Fatalf("unexpected initial progress: %+v", initProg)
	}

	feedOne := func(line string) Progress {
		t.Helper()
		events := p.Feed([]byte(line + "\n"))
		var last *Progress
		for _, ev := range events {
			if ev.Progress != nil {
				cp := *ev.Progress
				last = &cp
			}
		}
		if last == nil {
			t.Fatalf("expected Progress event for line %q", line)
		}
		return *last
	}

	prog := feedOne("Fetching limits for user 'myuser'...")
	if prog.StatusDetail != "Checking ScreenScraper account..." {
		t.Fatalf("auth check StatusDetail = %q", prog.StatusDetail)
	}

	prog = feedOne("ScreenScraper login error, using 1 thread")
	if prog.StatusDetail != "ScreenScraper login error (using 1 thread)" {
		t.Fatalf("login error StatusDetail = %q", prog.StatusDetail)
	}

	prog = feedOne("Setting threads to 1 as allowed")
	if prog.Threads != 1 || prog.StatusDetail != "Connected (1 thread)" {
		t.Fatalf("single thread: %+v", prog)
	}

	prog = feedOne("Setting threads to 4 as allowed")
	if prog.Threads != 4 || prog.StatusDetail != "Connected (4 threads)" {
		t.Fatalf("multi thread: %+v", prog)
	}

	prog = feedOne("User is allowed 4 threads, but user has set thread value manually to 2")
	if prog.Threads != 2 || prog.StatusDetail != "Connected (2 threads)" {
		t.Fatalf("manual threads: %+v", prog)
	}

	prog = feedOne("Reading and parsing resource cache...")
	if prog.StatusDetail != "Loading local cache..." {
		t.Fatalf("cache load StatusDetail = %q", prog.StatusDetail)
	}

	prog = feedOne("Parsing resource cache...")
	if prog.StatusDetail != "Loading local cache..." {
		t.Fatalf("parsing cache StatusDetail = %q", prog.StatusDetail)
	}

	prog = feedOne("Scanning input folder...")
	if prog.StatusDetail != "Scanning ROM files..." {
		t.Fatalf("scanning StatusDetail = %q", prog.StatusDetail)
	}

	prog = feedOne("Creating queue...")
	if prog.StatusDetail != "Scanning ROM files..." {
		t.Fatalf("creating queue StatusDetail = %q", prog.StatusDetail)
	}

	prog = feedOne("Starting scraping run on 12 files using 2 threads!")
	if prog.Phase != "scraping" || prog.Total != 12 || prog.Threads != 2 || prog.StatusDetail != "Scraping 12 files with 2 threads" {
		t.Fatalf("starting run: %+v", prog)
	}

	prog = feedOne("---- Game 'Super Metroid' found! :) ----")
	if prog.CurrentGame != "Super Metroid" || prog.LastOutcome != "found" || prog.StatusDetail != "Found: Super Metroid" {
		t.Fatalf("found game: %+v", prog)
	}

	prog = feedOne("---- Game 'Unknown Hack' not found :( ----")
	if prog.CurrentGame != "Unknown Hack" || prog.LastOutcome != "not_found" || prog.StatusDetail != "Not found: Unknown Hack" {
		t.Fatalf("not found game: %+v", prog)
	}

	prog = feedOne("---- Game 'Fuzzy Title' match (52%) too low! ----")
	if prog.CurrentGame != "Fuzzy Title" || prog.LastOutcome != "not_found" || prog.StatusDetail != "Not found: Fuzzy Title" {
		t.Fatalf("match too low game: %+v", prog)
	}

	prog = feedOne("---- Skipping game 'Link's Awakening' since it's already in cache ----")
	if prog.CurrentGame != "Link's Awakening" || prog.LastOutcome != "skipped" || prog.StatusDetail != "Skipped (cached): Link's Awakening" {
		t.Fatalf("skipped game: %+v", prog)
	}

	prog = feedOne("Writing resource cache...")
	if prog.StatusDetail != "Saving cache to disk..." {
		t.Fatalf("writing cache StatusDetail = %q", prog.StatusDetail)
	}

	prog = feedOne("Writing quick id...")
	if prog.StatusDetail != "Saving cache to disk..." {
		t.Fatalf("writing quick id StatusDetail = %q", prog.StatusDetail)
	}

	prog = feedOne("Resource gathering run completed.")
	if prog.StatusDetail != "Scrape complete" {
		t.Fatalf("scrape complete StatusDetail = %q", prog.StatusDetail)
	}

	gen := NewParser("generate")
	events := gen.Feed([]byte("Assembling game list...\nNow writing '/roms/snes/gamelist.xml'...\nGame list generation run completed.\n"))
	var genProgs []Progress
	for _, ev := range events {
		if ev.Progress != nil {
			genProgs = append(genProgs, *ev.Progress)
		}
	}
	if len(genProgs) != 3 {
		t.Fatalf("got %d generate progress events, want 3: %+v", len(genProgs), genProgs)
	}
	if genProgs[0].Phase != "generating" || genProgs[0].StatusDetail != "Assembling gamelist..." {
		t.Fatalf("assembling: %+v", genProgs[0])
	}
	if genProgs[1].Phase != "generating" || genProgs[1].StatusDetail != "Writing gamelist.xml..." {
		t.Fatalf("now writing: %+v", genProgs[1])
	}
	if genProgs[2].StatusDetail != "Gamelist complete" {
		t.Fatalf("gamelist complete: %+v", genProgs[2])
	}
}

func TestManagerEmitsInitialProgressOnStart(t *testing.T) {
	script := writeTestScript(t, `
sleep 0.1
printf "Starting scraping run on 1 files using 1 threads!\n"
`)

	progCh := make(chan Progress, 8)
	doneCh := make(chan JobStatus, 1)

	mgr := NewManager(Callbacks{
		OnProgress: func(p Progress) {
			progCh <- p
		},
		OnFinished: func(st JobStatus) {
			doneCh <- st
		},
	})

	startStatus, err := mgr.Start(script, JobRequest{
		Mode:     "scrape",
		Platform: "snes",
		Scraper:  "screenscraper",
	})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	if startStatus.Progress.Phase != "starting" || startStatus.Progress.StatusDetail != "Starting Skyscraper..." {
		t.Fatalf("unexpected startStatus.Progress: %+v", startStatus.Progress)
	}

	select {
	case first := <-progCh:
		if first.Phase != "starting" || first.StatusDetail != "Starting Skyscraper..." {
			t.Fatalf("first OnProgress = %+v, want starting / Starting Skyscraper...", first)
		}
		if first.Current != 0 || first.Total != 0 {
			t.Fatalf("first OnProgress counts = %d/%d, want 0/0", first.Current, first.Total)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for initial OnProgress")
	}

	select {
	case st := <-doneCh:
		if st.ExitCode == nil || *st.ExitCode != 0 {
			t.Fatalf("ExitCode = %v, want 0", st.ExitCode)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for OnFinished")
	}
}

func TestParserInlinePrefixedGameOutcomeLines(t *testing.T) {
	p := NewParser("scrape")
	sample := strings.Join([]string{
		"#1/150 (T1) Pass 1 ---- Game 'Super Mario World (USA)' found! :) ----",
		"#2/150 (T2) Pass 1 ---- Game 'Unknown Hack' not found :( ----",
		"#3/150 (T1) ---- Skipping game 'Chrono Trigger' since 'onlymissing' flag has been set ----",
		"#4/150 (T1) Pass 1 ---- Game 'Fuzzy Rom' match ('Other', score: 40, threshold: 65) too low :| ----",
		"",
	}, "\n")

	var progs []Progress
	for _, ev := range p.Feed([]byte(sample)) {
		if ev.Progress != nil {
			progs = append(progs, *ev.Progress)
		}
	}
	if len(progs) != 4 {
		t.Fatalf("got %d progress events, want 4: %+v", len(progs), progs)
	}
	if progs[0].CurrentGame != "Super Mario World (USA)" || progs[0].LastOutcome != "found" || progs[0].Current != 1 || progs[0].Total != 150 {
		t.Fatalf("found line mismatch: %+v", progs[0])
	}
	if progs[1].CurrentGame != "Unknown Hack" || progs[1].LastOutcome != "not_found" {
		t.Fatalf("not found line mismatch: %+v", progs[1])
	}
	if progs[2].CurrentGame != "Chrono Trigger" || progs[2].LastOutcome != "skipped" {
		t.Fatalf("skipped line mismatch: %+v", progs[2])
	}
	if progs[3].CurrentGame != "Fuzzy Rom" || progs[3].LastOutcome != "not_found" {
		t.Fatalf("match too low line mismatch: %+v", progs[3])
	}
}
