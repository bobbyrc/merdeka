package runner

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// Progress tracks live execution progress of a Skyscraper job.
type Progress struct {
	Current           int    `json:"current"`
	Total             int    `json:"total"`
	Found             int    `json:"found"`
	NotFound          int    `json:"notFound"`
	CurrentGame       string `json:"currentGame"`
	Elapsed           string `json:"elapsed"`
	ETA               string `json:"eta"`
	RequestsRemaining *int   `json:"requestsRemaining,omitempty"`
	Phase             string `json:"phase"` // "starting" | "scraping" | "generating" | "cache" | "done"
	StatusDetail      string `json:"statusDetail,omitempty"`
	Threads           int    `json:"threads,omitempty"`
	LastOutcome       string `json:"lastOutcome,omitempty"` // "found" | "not_found" | "skipped"
}

// MatchCandidate represents one candidate entry presented during interactive scraping.
type MatchCandidate struct {
	Index       int    `json:"index"`
	Title       string `json:"title"`
	Platform    string `json:"platform"`
	ReleaseDate string `json:"releaseDate"`
	Publisher   string `json:"publisher,omitempty"`
	Suggested   bool   `json:"suggested"`
}

// Prompt represents an interactive prompt waiting for user input.
type Prompt struct {
	ID           string           `json:"id"`
	Kind         string           `json:"kind"` // "match" | "confirm"
	CompareTitle string           `json:"compareTitle,omitempty"`
	Question     string           `json:"question"`
	Candidates   []MatchCandidate `json:"candidates,omitempty"`
}

// Summary holds end-of-run statistics emitted by Skyscraper.
type Summary struct {
	TotalGames      int    `json:"totalGames"`
	Processed       int    `json:"processed"`
	Skipped         int    `json:"skipped"`
	AvgMatch        string `json:"avgMatch,omitempty"`
	AvgCompleteness string `json:"avgCompleteness,omitempty"`
	CompletionTime  string `json:"completionTime,omitempty"`
	SkippedFile     string `json:"skippedFile,omitempty"`
}

// ParseEvent represents a single parsed output item from a stream chunk.
type ParseEvent struct {
	LogLine  *string
	Progress *Progress
	Prompt   *Prompt
}

var (
	reANSI              = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]`)
	reSettingThreads    = regexp.MustCompile(`Setting threads to (\d+) as allowed`)
	reManualThreads     = regexp.MustCompile(`User is allowed (\d+) threads?, but user has set thread value manually to (\d+)`)
	reStartingRun       = regexp.MustCompile(`^Starting scraping run on (\d+) files? using (\d+) threads?`)
	reGameFound         = regexp.MustCompile(`---- Game '(.+)' found!`)
	reGameNotFound      = regexp.MustCompile(`---- Game '(.+)' not found`)
	reGameMatchTooLow   = regexp.MustCompile(`---- Game '(.+)' match \(.+\) too low`)
	reGameSkipping      = regexp.MustCompile(`---- Skipping game '(.+?)'(?:\s|[,:.!]|$)`)
	reNowWriting        = regexp.MustCompile(`Now writing '(.+)'`)
	reCounterWithStats  = regexp.MustCompile(`#(\d+)/(\d+),\s*\((\d+)/(\d+)\)`)
	reCounterThread     = regexp.MustCompile(`#(\d+)/(\d+)\s+\(T\d+\)`)
	reElapsed           = regexp.MustCompile(`^Elapsed time\s*:\s*(.+)$`)
	reETA               = regexp.MustCompile(`^Est\.\s*time left\s*:\s*(.+)$`)
	reRequestsRemaining = regexp.MustCompile(`'[^']+'\s+requests remaining:\s*(\d+)`)

	reSummaryTime         = regexp.MustCompile(`^Total completion time:\s*(.+)$`)
	reSummaryAvgMatch     = regexp.MustCompile(`^Average search match:\s*(.+)$`)
	reSummaryAvgComplete  = regexp.MustCompile(`^Average entry completeness:\s*(.+)$`)
	reSummaryTotalGames   = regexp.MustCompile(`^Total number of games:\s*(\d+)`)
	reSummaryProcessed    = regexp.MustCompile(`^Successfully processed games:\s*(\d+)`)
	reSummarySkipped      = regexp.MustCompile(`^Skipped games:\s*(\d+)(?:\s*\(Filenames saved to '([^']+)'\))?`)
	reSummarySkippedFile  = regexp.MustCompile(`Filenames saved to '([^']+)'`)

	reMatchStart        = regexp.MustCompile(`^Potential entries for '(.+)':$`)
	reCandidateTitle    = regexp.MustCompile(`^(\d+):\s*Title:\s*(.+)$`)
	reCandidatePlatform = regexp.MustCompile(`^Platform:\s*'(.*)'$`)
	reCandidateRelease  = regexp.MustCompile(`^Release date:\s*'([^']*)'(?:,\s*Publisher:\s*'(.*)')?$`)
)

// Parser incrementally parses Skyscraper PTY output chunks into logs, progress,
// interactive prompts, and completion summaries.
type Parser struct {
	mode                 string
	buf                  []byte
	progress             Progress
	summary              *Summary
	inMatchBlock         bool
	matchTitle           string
	candidates           []MatchCandidate
	partialPromptEmitted bool
	promptSeq            int
}

// NewParser constructs a Parser initialized for the given job mode.
func NewParser(mode string) *Parser {
	return &Parser{
		mode: mode,
		progress: Progress{
			Phase:        "starting",
			StatusDetail: "Starting Skyscraper...",
		},
	}
}

// Feed ingests a chunk of raw PTY output and returns parsed events in order.
func (p *Parser) Feed(chunk []byte) []ParseEvent {
	if len(chunk) == 0 {
		return nil
	}
	p.buf = append(p.buf, chunk...)

	var events []ParseEvent
	for {
		idx := -1
		for i, b := range p.buf {
			if b == '\n' {
				idx = i
				break
			}
		}
		if idx == -1 {
			break
		}

		rawLine := string(p.buf[:idx])
		p.buf = p.buf[idx+1:]

		clean := cleanOutput(rawLine)
		wasPartial := p.partialPromptEmitted
		p.partialPromptEmitted = false

		lineCopy := clean
		events = append(events, ParseEvent{LogLine: &lineCopy})
		events = append(events, p.parseLine(clean, wasPartial)...)
	}

	if len(p.buf) > 0 && !p.partialPromptEmitted {
		cleanRem := cleanOutput(string(p.buf))
		trimmed := strings.TrimSpace(cleanRem)
		if trimmed != "" {
			if prompt := p.detectPrompt(trimmed); prompt != nil {
				p.partialPromptEmitted = true
				events = append(events, ParseEvent{Prompt: prompt})
			}
		}
	}

	return events
}

// Flush emits any remaining buffered partial line when the stream ends.
func (p *Parser) Flush() []ParseEvent {
	if len(p.buf) == 0 {
		return nil
	}
	clean := cleanOutput(string(p.buf))
	p.buf = nil
	wasPartial := p.partialPromptEmitted
	p.partialPromptEmitted = false

	if clean == "" {
		return nil
	}

	lineCopy := clean
	events := []ParseEvent{{LogLine: &lineCopy}}
	if !wasPartial {
		events = append(events, p.parseLine(clean, false)...)
	}
	return events
}

// Progress returns a copy of the latest parsed Progress state.
func (p *Parser) Progress() Progress {
	return cloneProgress(p.progress)
}

// Summary returns a copy of the parsed Summary, or nil if no summary lines were seen.
func (p *Parser) Summary() *Summary {
	if p.summary == nil {
		return nil
	}
	s := *p.summary
	return &s
}

func (p *Parser) parseLine(clean string, wasPartialPrompt bool) []ParseEvent {
	trimmed := strings.TrimSpace(clean)
	if trimmed == "" {
		return nil
	}

	var events []ParseEvent

	if p.mode == "cache" && p.progress.Phase == "starting" {
		p.progress.Phase = "cache"
		prog := cloneProgress(p.progress)
		events = append(events, ParseEvent{Progress: &prog})
	}

	if p.inMatchBlock {
		if m := reCandidateTitle.FindStringSubmatch(trimmed); m != nil {
			idx, _ := strconv.Atoi(m[1])
			rhs := strings.TrimSpace(m[2])
			suggested := false
			if markerIdx := strings.Index(rhs, "<-- Skyscraper's choice"); markerIdx != -1 {
				suggested = true
				rhs = strings.TrimSpace(rhs[:markerIdx])
			}
			title := stripSingleQuotes(rhs)
			p.candidates = append(p.candidates, MatchCandidate{
				Index:     idx,
				Title:     title,
				Suggested: suggested,
			})
			return events
		}
		if m := reCandidatePlatform.FindStringSubmatch(trimmed); m != nil && len(p.candidates) > 0 {
			p.candidates[len(p.candidates)-1].Platform = m[1]
			return events
		}
		if m := reCandidateRelease.FindStringSubmatch(trimmed); m != nil && len(p.candidates) > 0 {
			p.candidates[len(p.candidates)-1].ReleaseDate = m[1]
			if len(m) > 2 {
				p.candidates[len(p.candidates)-1].Publisher = m[2]
			}
			return events
		}
		if !wasPartialPrompt && strings.Contains(trimmed, "Please choose the preferred entry") {
			if prompt := p.emitMatchPrompt(trimmed); prompt != nil {
				events = append(events, ParseEvent{Prompt: prompt})
				return events
			}
		}
	}

	if m := reMatchStart.FindStringSubmatch(trimmed); m != nil {
		p.inMatchBlock = true
		p.matchTitle = m[1]
		p.candidates = nil
		return events
	}

	if !wasPartialPrompt {
		if prompt := p.detectPrompt(trimmed); prompt != nil {
			events = append(events, ParseEvent{Prompt: prompt})
			return events
		}
	}

	progressUpdated := false

	if strings.Contains(trimmed, "Fetching limits for user") {
		p.progress.StatusDetail = "Checking ScreenScraper account..."
		progressUpdated = true
	} else if strings.Contains(trimmed, "ScreenScraper login error") {
		p.progress.StatusDetail = "ScreenScraper login error (using 1 thread)"
		progressUpdated = true
	} else if m := reSettingThreads.FindStringSubmatch(trimmed); m != nil {
		n, _ := strconv.Atoi(m[1])
		p.progress.Threads = n
		p.progress.StatusDetail = fmt.Sprintf("Connected (%d %s)", n, threadWord(n))
		progressUpdated = true
	} else if m := reManualThreads.FindStringSubmatch(trimmed); m != nil {
		manualN, _ := strconv.Atoi(m[2])
		p.progress.Threads = manualN
		p.progress.StatusDetail = fmt.Sprintf("Connected (%d %s)", manualN, threadWord(manualN))
		progressUpdated = true
	} else if strings.Contains(trimmed, "Reading and parsing resource cache") || strings.Contains(trimmed, "Parsing resource cache") {
		p.progress.StatusDetail = "Loading local cache..."
		progressUpdated = true
	} else if !strings.HasPrefix(trimmed, "---- ") && (strings.Contains(trimmed, "Scanning") || strings.Contains(trimmed, "Creating queue")) {
		p.progress.StatusDetail = "Scanning ROM files..."
		progressUpdated = true
	} else if strings.Contains(trimmed, "Assembling game list") {
		p.progress.Phase = "generating"
		p.progress.StatusDetail = "Assembling gamelist..."
		progressUpdated = true
	} else if m := reNowWriting.FindStringSubmatch(trimmed); m != nil {
		p.progress.Phase = "generating"
		p.progress.StatusDetail = "Writing " + filepath.Base(m[1]) + "..."
		progressUpdated = true
	} else if strings.Contains(trimmed, "Writing resource cache") || strings.Contains(trimmed, "Writing quick id") {
		p.progress.StatusDetail = "Saving cache to disk..."
		progressUpdated = true
	} else if strings.Contains(trimmed, "Resource gathering run completed") {
		p.progress.StatusDetail = "Scrape complete"
		progressUpdated = true
	} else if strings.Contains(trimmed, "Game list generation run completed") {
		p.progress.StatusDetail = "Gamelist complete"
		progressUpdated = true
	}

	if m := reStartingRun.FindStringSubmatch(trimmed); m != nil {
		files, _ := strconv.Atoi(m[1])
		threads, _ := strconv.Atoi(m[2])
		p.progress.Total = files
		p.progress.Threads = threads
		p.progress.Phase = "scraping"
		p.progress.StatusDetail = fmt.Sprintf("Scraping %d files with %d %s", files, threads, threadWord(threads))
		progressUpdated = true
	}

	if m := reGameFound.FindStringSubmatch(trimmed); m != nil {
		p.progress.CurrentGame = m[1]
		p.progress.LastOutcome = "found"
		p.progress.StatusDetail = "Found: " + m[1]
		p.ensureActivePhase()
		progressUpdated = true
	} else if m := reGameNotFound.FindStringSubmatch(trimmed); m != nil {
		p.progress.CurrentGame = m[1]
		p.progress.LastOutcome = "not_found"
		p.progress.StatusDetail = "Not found: " + m[1]
		p.ensureActivePhase()
		progressUpdated = true
	} else if m := reGameMatchTooLow.FindStringSubmatch(trimmed); m != nil {
		p.progress.CurrentGame = m[1]
		p.progress.LastOutcome = "not_found"
		p.progress.StatusDetail = "Not found: " + m[1]
		p.ensureActivePhase()
		progressUpdated = true
	} else if m := reGameSkipping.FindStringSubmatch(trimmed); m != nil {
		p.progress.CurrentGame = m[1]
		p.progress.LastOutcome = "skipped"
		p.progress.StatusDetail = "Skipped (cached): " + m[1]
		p.ensureActivePhase()
		progressUpdated = true
	}

	if m := reCounterWithStats.FindStringSubmatch(trimmed); m != nil {
		p.progress.Current, _ = strconv.Atoi(m[1])
		p.progress.Total, _ = strconv.Atoi(m[2])
		p.progress.Found, _ = strconv.Atoi(m[3])
		p.progress.NotFound, _ = strconv.Atoi(m[4])
		p.ensureActivePhase()
		progressUpdated = true
	} else if m := reCounterThread.FindStringSubmatch(trimmed); m != nil {
		p.progress.Current, _ = strconv.Atoi(m[1])
		p.progress.Total, _ = strconv.Atoi(m[2])
		p.ensureActivePhase()
		progressUpdated = true
	}

	if m := reElapsed.FindStringSubmatch(trimmed); m != nil {
		p.progress.Elapsed = strings.TrimSpace(m[1])
		progressUpdated = true
	}
	if m := reETA.FindStringSubmatch(trimmed); m != nil {
		p.progress.ETA = strings.TrimSpace(m[1])
		progressUpdated = true
	}
	if m := reRequestsRemaining.FindStringSubmatch(trimmed); m != nil {
		rem, _ := strconv.Atoi(m[1])
		p.progress.RequestsRemaining = &rem
		progressUpdated = true
	}

	if p.mode == "generate" && p.progress.Phase == "starting" {
		if strings.Contains(trimmed, "Generating") ||
			strings.Contains(trimmed, "Assembling") ||
			strings.Contains(trimmed, "Writing") ||
			strings.Contains(trimmed, "Parsing") {
			p.progress.Phase = "generating"
			progressUpdated = true
		}
	}

	if progressUpdated {
		prog := cloneProgress(p.progress)
		events = append(events, ParseEvent{Progress: &prog})
	}

	p.parseSummaryLine(trimmed)

	return events
}

func (p *Parser) parseSummaryLine(trimmed string) {
	if m := reSummaryTime.FindStringSubmatch(trimmed); m != nil {
		p.ensureSummary().CompletionTime = strings.TrimSpace(m[1])
		return
	}
	if m := reSummaryAvgMatch.FindStringSubmatch(trimmed); m != nil {
		p.ensureSummary().AvgMatch = strings.TrimSpace(m[1])
		return
	}
	if m := reSummaryAvgComplete.FindStringSubmatch(trimmed); m != nil {
		p.ensureSummary().AvgCompleteness = strings.TrimSpace(m[1])
		return
	}
	if m := reSummaryTotalGames.FindStringSubmatch(trimmed); m != nil {
		n, _ := strconv.Atoi(m[1])
		p.ensureSummary().TotalGames = n
		return
	}
	if m := reSummaryProcessed.FindStringSubmatch(trimmed); m != nil {
		n, _ := strconv.Atoi(m[1])
		p.ensureSummary().Processed = n
		return
	}
	if m := reSummarySkipped.FindStringSubmatch(trimmed); m != nil {
		n, _ := strconv.Atoi(m[1])
		s := p.ensureSummary()
		s.Skipped = n
		if len(m) > 2 && m[2] != "" {
			s.SkippedFile = m[2]
		}
		return
	}
	if p.summary != nil {
		if m := reSummarySkippedFile.FindStringSubmatch(trimmed); m != nil {
			p.summary.SkippedFile = m[1]
		}
	}
}

func (p *Parser) detectPrompt(trimmed string) *Prompt {
	if p.inMatchBlock && strings.Contains(trimmed, "Please choose the preferred entry") {
		return p.emitMatchPrompt(trimmed)
	}
	if strings.HasSuffix(trimmed, "(y/N)?") || strings.HasSuffix(trimmed, "(Y/n)?") {
		p.promptSeq++
		return &Prompt{
			ID:       fmt.Sprintf("prompt-%d", p.promptSeq),
			Kind:     "confirm",
			Question: trimmed,
		}
	}
	return nil
}

func (p *Parser) emitMatchPrompt(question string) *Prompt {
	p.promptSeq++
	cands := make([]MatchCandidate, len(p.candidates))
	copy(cands, p.candidates)

	prompt := &Prompt{
		ID:           fmt.Sprintf("prompt-%d", p.promptSeq),
		Kind:         "match",
		CompareTitle: p.matchTitle,
		Question:     question,
		Candidates:   cands,
	}

	p.inMatchBlock = false
	p.matchTitle = ""
	p.candidates = nil
	return prompt
}

func (p *Parser) ensureActivePhase() {
	if p.progress.Phase != "starting" {
		return
	}
	switch p.mode {
	case "generate":
		p.progress.Phase = "generating"
	case "cache":
		p.progress.Phase = "cache"
	default:
		p.progress.Phase = "scraping"
	}
}

func (p *Parser) ensureSummary() *Summary {
	if p.summary == nil {
		p.summary = &Summary{}
	}
	return p.summary
}

func threadWord(n int) string {
	if n == 1 {
		return "thread"
	}
	return "threads"
}

func cleanOutput(s string) string {
	s = strings.ReplaceAll(s, "\r", "")
	return reANSI.ReplaceAllString(s, "")
}

func stripSingleQuotes(s string) string {
	if len(s) >= 2 && strings.HasPrefix(s, "'") && strings.HasSuffix(s, "'") {
		return s[1 : len(s)-1]
	}
	return s
}

func cloneProgress(p Progress) Progress {
	out := p
	if p.RequestsRemaining != nil {
		v := *p.RequestsRemaining
		out.RequestsRemaining = &v
	}
	return out
}

func clonePrompt(p *Prompt) *Prompt {
	if p == nil {
		return nil
	}
	out := *p
	if len(p.Candidates) > 0 {
		out.Candidates = make([]MatchCandidate, len(p.Candidates))
		copy(out.Candidates, p.Candidates)
	}
	return &out
}
