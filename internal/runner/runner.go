package runner

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
)

const (
	defaultKillTimeout = 5 * time.Second
	maxRecentLogs      = 2000
	ptyReadBufSize     = 4096
)

// JobStatus is a point-in-time snapshot of a runner job.
type JobStatus struct {
	Running        bool     `json:"running"`
	JobID          string   `json:"jobId"`
	Mode           string   `json:"mode"`
	Platform       string   `json:"platform"`
	Scraper        string   `json:"scraper"`
	CommandDisplay string   `json:"commandDisplay"`
	Progress       Progress `json:"progress"`
	ActivePrompt   *Prompt  `json:"activePrompt,omitempty"`
	ExitCode       *int     `json:"exitCode,omitempty"`
	Error          string   `json:"error,omitempty"`
	Summary        *Summary `json:"summary,omitempty"`
}

// Callbacks receives live notifications from a running job.
type Callbacks struct {
	OnLog           func(line string)
	OnProgress      func(p Progress)
	OnPrompt        func(prompt Prompt)
	OnPromptCleared func()
	OnFinished      func(status JobStatus)
}

// Manager runs and supervises a Skyscraper child process inside a PTY.
type Manager struct {
	mu          sync.Mutex
	cbMu        sync.Mutex
	cb          Callbacks
	killTimeout time.Duration

	jobSeq  int
	status  JobStatus
	logs    []string
	cmd     *exec.Cmd
	ptmx    *os.File
	doneCh  chan struct{}
	reaping bool
}

// NewManager creates a Manager configured with the given callbacks.
func NewManager(cb Callbacks) *Manager {
	return &Manager{
		cb:          cb,
		killTimeout: defaultKillTimeout,
	}
}

// Start launches binaryPath with arguments built from req inside a PTY.
func (m *Manager) Start(binaryPath string, req JobRequest) (JobStatus, error) {
	if strings.TrimSpace(binaryPath) == "" {
		return JobStatus{}, errors.New("binaryPath is required")
	}

	args, display, err := BuildArgs(req)
	if err != nil {
		return JobStatus{}, err
	}

	m.mu.Lock()
	if m.status.Running {
		m.mu.Unlock()
		return JobStatus{}, errors.New("a job is already running")
	}

	cmd := exec.Command(binaryPath, args...)
	cmd.Env = withEnvOverrides(os.Environ(), [][2]string{
		{"NO_COLOR", "1"},
		{"TERM", "dumb"},
	})

	ptmx, err := pty.Start(cmd)
	if err != nil {
		m.mu.Unlock()
		return JobStatus{}, fmt.Errorf("start pty process: %w", err)
	}

	m.jobSeq++
	jobID := fmt.Sprintf("job-%d", m.jobSeq)
	doneCh := make(chan struct{})
	parser := NewParser(req.Mode)

	m.logs = nil
	m.cmd = cmd
	m.ptmx = ptmx
	m.doneCh = doneCh
	m.reaping = false
	m.status = JobStatus{
		Running:        true,
		JobID:          jobID,
		Mode:           req.Mode,
		Platform:       req.Platform,
		Scraper:        req.Scraper,
		CommandDisplay: display,
		Progress:       parser.Progress(),
	}

	snapshot := cloneStatus(m.status)
	m.mu.Unlock()

	go m.runLoop(cmd, ptmx, parser, doneCh)

	return snapshot, nil
}

// Respond writes a user reply to the active interactive prompt.
func (m *Manager) Respond(response string) error {
	m.cbMu.Lock()
	defer m.cbMu.Unlock()

	m.mu.Lock()
	if !m.status.Running || m.ptmx == nil {
		m.mu.Unlock()
		return errors.New("no job is running")
	}
	if m.status.ActivePrompt == nil {
		m.mu.Unlock()
		return errors.New("no active prompt")
	}

	ptmx := m.ptmx
	savedPrompt := m.status.ActivePrompt
	onCleared := m.cb.OnPromptCleared
	m.status.ActivePrompt = nil
	m.mu.Unlock()

	if onCleared != nil {
		onCleared()
	}

	payload := response
	if !strings.HasSuffix(payload, "\n") {
		payload += "\n"
	}
	if _, err := io.WriteString(ptmx, payload); err != nil {
		m.mu.Lock()
		if m.status.Running && m.ptmx == ptmx && m.status.ActivePrompt == nil {
			m.status.ActivePrompt = savedPrompt
		}
		m.mu.Unlock()
		return fmt.Errorf("write prompt response: %w", err)
	}

	return nil
}

// Cancel sends SIGINT to the running process and escalates to SIGKILL if it
// does not exit within the grace timeout.
func (m *Manager) Cancel() error {
	m.mu.Lock()
	if !m.status.Running || m.cmd == nil || m.cmd.Process == nil {
		m.mu.Unlock()
		return nil
	}

	proc := m.cmd.Process
	pid := proc.Pid
	ptmx := m.ptmx
	doneCh := m.doneCh
	timeout := m.killTimeout
	reaping := m.reaping
	err := signalProcessOrGroup(proc, pid, syscall.SIGINT, reaping)
	m.mu.Unlock()

	if err != nil {
		return fmt.Errorf("send SIGINT: %w", err)
	}

	go func() {
		timer := time.NewTimer(timeout)
		defer timer.Stop()

		select {
		case <-doneCh:
			return
		case <-timer.C:
			m.mu.Lock()
			stillRunning := m.doneCh == doneCh && m.status.Running && m.cmd != nil && m.cmd.Process == proc
			if stillRunning && !m.reaping {
				_ = signalProcessOrGroup(proc, pid, syscall.SIGKILL, false)
				if ptmx != nil {
					_ = ptmx.Close()
				}
			} else if stillRunning {
				_ = proc.Signal(syscall.SIGKILL)
			}
			m.mu.Unlock()
		}
	}()

	return nil
}

func signalProcessOrGroup(proc *os.Process, pid int, sig syscall.Signal, reaping bool) error {
	if !reaping && pid > 0 {
		err := syscall.Kill(-pid, sig)
		if err == nil {
			return nil
		}
		if !errors.Is(err, syscall.ESRCH) && !errors.Is(err, syscall.EPERM) {
			return err
		}
	}
	err := proc.Signal(sig)
	if err == nil || errors.Is(err, os.ErrProcessDone) || errors.Is(err, syscall.ESRCH) {
		return nil
	}
	return err
}

// Status returns a copy of the current JobStatus.
func (m *Manager) Status() JobStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	return cloneStatus(m.status)
}

// RecentLogs returns a copy of buffered log lines from the current or last job.
func (m *Manager) RecentLogs() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]string, len(m.logs))
	copy(out, m.logs)
	return out
}

func (m *Manager) logCallback() func(string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.cb.OnLog
}

func (m *Manager) waitDone() <-chan struct{} {
	m.mu.Lock()
	ch := m.doneCh
	m.mu.Unlock()
	if ch == nil {
		closed := make(chan struct{})
		close(closed)
		return closed
	}
	return ch
}

func (m *Manager) runLoop(cmd *exec.Cmd, ptmx *os.File, parser *Parser, doneCh chan struct{}) {
	m.cbMu.Lock()
	m.mu.Lock()
	onProgress := m.cb.OnProgress
	m.mu.Unlock()
	if onProgress != nil {
		onProgress(parser.Progress())
	}
	m.cbMu.Unlock()

	buf := make([]byte, ptyReadBufSize)
	var readErr error

	for {
		n, err := ptmx.Read(buf)
		if n > 0 {
			m.applyEvents(parser.Feed(buf[:n]), parser)
		}
		if err != nil {
			if !errors.Is(err, io.EOF) && !errors.Is(err, syscall.EIO) && !errors.Is(err, os.ErrClosed) {
				readErr = err
			}
			break
		}
	}

	m.applyEvents(parser.Flush(), parser)

	m.mu.Lock()
	m.reaping = true
	m.mu.Unlock()

	waitErr := cmd.Wait()
	_ = ptmx.Close()

	exitCode := 0
	if waitErr != nil {
		var exitErr *exec.ExitError
		if errors.As(waitErr, &exitErr) {
			exitCode = exitErr.ExitCode()
		} else {
			exitCode = -1
		}
	}

	m.cbMu.Lock()
	m.mu.Lock()
	close(doneCh)

	hadPrompt := m.status.ActivePrompt != nil
	m.status.Running = false
	m.status.ActivePrompt = nil
	m.status.Progress = parser.Progress()
	m.status.Progress.Phase = "done"
	m.status.ExitCode = &exitCode
	m.status.Summary = parser.Summary()
	if waitErr != nil {
		m.status.Error = waitErr.Error()
	} else if readErr != nil {
		m.status.Error = readErr.Error()
	}

	m.reaping = false
	m.cmd = nil
	m.ptmx = nil

	finalStatus := cloneStatus(m.status)
	onPromptCleared := m.cb.OnPromptCleared
	onFinished := m.cb.OnFinished
	m.mu.Unlock()

	if hadPrompt && onPromptCleared != nil {
		onPromptCleared()
	}
	if onFinished != nil {
		onFinished(finalStatus)
	}
	m.cbMu.Unlock()
}

func (m *Manager) applyEvents(events []ParseEvent, parser *Parser) {
	if len(events) == 0 {
		return
	}

	m.cbMu.Lock()
	defer m.cbMu.Unlock()

	m.mu.Lock()
	for _, ev := range events {
		if ev.LogLine != nil {
			m.appendLogLocked(*ev.LogLine)
		}
		if ev.Progress != nil {
			m.status.Progress = cloneProgress(*ev.Progress)
		}
		if ev.Prompt != nil {
			m.status.ActivePrompt = clonePrompt(ev.Prompt)
		}
	}
	if s := parser.Summary(); s != nil {
		m.status.Summary = s
	}
	cb := m.cb
	m.mu.Unlock()

	for _, ev := range events {
		if ev.LogLine != nil && cb.OnLog != nil {
			cb.OnLog(*ev.LogLine)
		}
		if ev.Progress != nil && cb.OnProgress != nil {
			cb.OnProgress(cloneProgress(*ev.Progress))
		}
		if ev.Prompt != nil && cb.OnPrompt != nil {
			cb.OnPrompt(*clonePrompt(ev.Prompt))
		}
	}
}

func (m *Manager) appendLogLocked(line string) {
	m.logs = append(m.logs, line)
	if len(m.logs) > maxRecentLogs {
		excess := len(m.logs) - maxRecentLogs
		copy(m.logs, m.logs[excess:])
		m.logs = m.logs[:maxRecentLogs]
	}
}

func cloneStatus(s JobStatus) JobStatus {
	out := s
	out.Progress = cloneProgress(s.Progress)
	out.ActivePrompt = clonePrompt(s.ActivePrompt)
	if s.ExitCode != nil {
		v := *s.ExitCode
		out.ExitCode = &v
	}
	if s.Summary != nil {
		v := *s.Summary
		out.Summary = &v
	}
	return out
}

func withEnvOverrides(base []string, overrides [][2]string) []string {
	replaceKeys := make(map[string]struct{}, len(overrides))
	for _, kv := range overrides {
		replaceKeys[kv[0]] = struct{}{}
	}
	out := make([]string, 0, len(base)+len(overrides))
	for _, entry := range base {
		k, _, ok := strings.Cut(entry, "=")
		if ok {
			if _, replace := replaceKeys[k]; replace {
				continue
			}
		}
		out = append(out, entry)
	}
	for _, kv := range overrides {
		out = append(out, kv[0]+"="+kv[1])
	}
	return out
}
