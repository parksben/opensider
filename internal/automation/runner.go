package automation

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/parksben/opensider/internal/acp"
	"github.com/parksben/opensider/internal/connectors"
	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/protocol"
)

const (
	runIdleTimeoutDefault = 5 * time.Minute
	historyBudgetChars    = 80000
)

// runIdleTimeout returns the silence window after which a scheduled run is cancelled.
// OPENSIDER_AUTOMATION_TIMEOUT_MS overrides the window for tests and debugging.
func runIdleTimeout() time.Duration {
	if raw := strings.TrimSpace(os.Getenv("OPENSIDER_AUTOMATION_TIMEOUT_MS")); raw != "" {
		var ms int64
		if _, err := fmt.Sscanf(raw, "%d", &ms); err == nil && ms > 0 {
			return time.Duration(ms) * time.Millisecond
		}
	}
	return runIdleTimeoutDefault
}

func tryRunLock(jobID string) (func(), bool) {
	lockPath := runLockDir(jobID)
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o755); err != nil {
		return nil, false
	}
	if err := os.Mkdir(lockPath, 0o700); err != nil {
		if !runLockStale(jobID) {
			return nil, false
		}
		_ = os.RemoveAll(lockPath)
		if err := os.Mkdir(lockPath, 0o700); err != nil {
			return nil, false
		}
	}
	writeRunLockOwner(lockPath)
	return func() { _ = os.RemoveAll(lockPath) }, true
}

type runRecorder struct {
	mu        sync.Mutex
	rec       RunRecord
	tailText  strings.Builder
	seenTools map[string]bool
}

func newRunRecorder(rec RunRecord) *runRecorder {
	return &runRecorder{rec: rec, seenTools: map[string]bool{}}
}

func (r *runRecorder) appendText(text string) {
	if text == "" {
		return
	}
	r.mu.Lock()
	r.tailText.WriteString(text)
	r.mu.Unlock()
}

// A tool call starts a new assistant phase: only text emitted after the last
// tool call belongs to the final result. Later tool_call_update messages for
// the same tool must not wipe text that has already arrived.
func (r *runRecorder) addToolUpdate(update map[string]any) {
	toolID := strValue(update["toolCallId"])
	r.mu.Lock()
	defer r.mu.Unlock()
	if toolID != "" && r.seenTools[toolID] {
		return
	}
	r.tailText.Reset()
	if toolID != "" {
		r.seenTools[toolID] = true
	}
}

func (r *runRecorder) snapshot() RunRecord {
	r.mu.Lock()
	defer r.mu.Unlock()
	rec := r.rec
	rec.Events = []RunEvent{}
	return rec
}

func (r *runRecorder) finalText() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return strings.TrimSpace(r.tailText.String())
}

func strValue(value any) string {
	if s, ok := value.(string); ok {
		return s
	}
	return ""
}

func mapSlice(value any) []map[string]any {
	items, ok := value.([]any)
	if !ok {
		return nil
	}
	out := make([]map[string]any, 0, len(items))
	for _, item := range items {
		if entry, ok := item.(map[string]any); ok {
			out = append(out, entry)
		}
	}
	return out
}

var (
	allowDenyPattern   = regexp.MustCompile(`(?i)(reject|deny|cancel|拒绝)`)
	allowAlwaysPattern = regexp.MustCompile(`(?i)(always|unrestricted|始终)`)
	allowPattern       = regexp.MustCompile(`(?i)(once|allow|approve|yes|允许)`)
)

func autoAllowOptionID(params map[string]any) string {
	best := ""
	bestScore := -1
	for _, option := range mapSlice(params["options"]) {
		id := strValue(option["optionId"])
		if id == "" {
			id = strValue(option["id"])
		}
		if id == "" {
			continue
		}
		text := strings.ToLower(id + " " + strValue(option["name"]) + " " + strValue(option["kind"]))
		score := 1
		switch {
		case allowDenyPattern.MatchString(text):
			score = 0
		case allowAlwaysPattern.MatchString(text):
			score = 3
		case allowPattern.MatchString(text):
			score = 2
		}
		if score > bestScore {
			bestScore, best = score, id
		}
	}
	if bestScore <= 0 {
		return ""
	}
	return best
}

func autoCursorResult(method string, params map[string]any) (any, bool) {
	switch method {
	case "cursor/ask_question":
		questions := mapSlice(params["questions"])
		answers := make([]any, 0, len(questions))
		for _, question := range questions {
			selected := []any{}
			if options := mapSlice(question["options"]); len(options) > 0 {
				if optionID := strValue(options[0]["id"]); optionID != "" {
					selected = append(selected, optionID)
				}
			}
			answers = append(answers, map[string]any{
				"questionId":        strValue(question["id"]),
				"questionType":      "single",
				"selectedOptionIds": selected,
			})
		}
		return map[string]any{"outcome": map[string]any{"outcome": "answered", "answers": answers}}, true
	case "cursor/create_plan":
		return map[string]any{"outcome": map[string]any{"outcome": "accepted"}}, true
	default:
		return nil, false
	}
}

func extractChunkText(content any) string {
	switch value := content.(type) {
	case string:
		return value
	case map[string]any:
		return strValue(value["text"])
	default:
		return ""
	}
}

func jobWorkspace(job CronJob) string {
	if strings.TrimSpace(job.Workspace) != "" {
		return job.Workspace
	}
	if cwd, err := os.Getwd(); err == nil && cwd != "" {
		return cwd
	}
	return paths.WorkspaceDir()
}

func buildHandoff(job CronJob) string {
	var parts []string
	if strings.TrimSpace(job.Memory) != "" {
		parts = append(parts, "【任务长期记忆（此前执行自动压缩）】\n"+strings.TrimSpace(job.Memory))
	}
	var recent []string
	count := 0
	for _, run := range job.Runs {
		if run.Skipped || strings.TrimSpace(run.FinalText) == "" {
			continue
		}
		when := time.UnixMilli(run.At).In(time.Local).Format("2006-01-02 15:04")
		text := strings.TrimSpace(run.FinalText)
		if len(text) > 2000 {
			text = text[:2000] + "…"
		}
		recent = append(recent, fmt.Sprintf("- %s（%s）\n%s", when, statusText(run), text))
		count++
		if count >= 3 {
			break
		}
	}
	if len(recent) > 0 {
		parts = append(parts, "【最近执行结果】\n"+strings.Join(recent, "\n"))
	}
	return strings.Join(parts, "\n\n")
}

func statusText(run RunSummary) string {
	if run.OK {
		return "成功"
	}
	if run.Error != "" {
		return "失败：" + run.Error
	}
	return "未完成"
}

func buildRunPrompt(job CronJob, handoff string) string {
	var b strings.Builder
	b.WriteString("你正在执行一个【定时任务】（由操作系统定时触发，无人在现场）。请直接完成下面的任务，不要向用户提问，不要等待确认。\n\n")
	b.WriteString("【任务内容】\n")
	b.WriteString(strings.TrimSpace(job.Prompt))
	b.WriteString("\n\n输出要求：只给出最终结果本身；若需要写入文件，请写到工作区；使用 Markdown 组织最终结果。")
	if strings.TrimSpace(handoff) != "" {
		b.WriteString("\n\n")
		b.WriteString(handoff)
	}
	return b.String()
}

func makeACPClient(agent *detect.ResolvedAgent, cwd string, recorderRef **runRecorder, onActivity func()) *acp.Client {
	var client *acp.Client
	touch := func() {
		if onActivity != nil {
			onActivity()
		}
	}
	handlers := acp.Handlers{
		OnUpdate: func(update map[string]any, sessionID string) {
			touch()
			if *recorderRef == nil {
				return
			}
			switch strValue(update["sessionUpdate"]) {
			case "agent_message_chunk":
				(*recorderRef).appendText(extractChunkText(update["content"]))
			case "tool_call", "tool_call_update":
				(*recorderRef).addToolUpdate(update)
			}
		},
		OnPermission: func(id int, params map[string]any, sessionID string) {
			touch()
			if client != nil {
				if optionID := autoAllowOptionID(params); optionID != "" {
					client.Respond(id, map[string]any{"outcome": map[string]any{"outcome": "selected", "optionId": optionID}})
				} else {
					client.Respond(id, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
				}
			}
		},
		OnCursor: func(id *int, method string, params map[string]any, sessionID string) {
			touch()
			if id == nil || client == nil {
				return
			}
			if result, ok := autoCursorResult(method, params); ok {
				client.Respond(*id, result)
			} else {
				client.Respond(*id, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
			}
		},
	}
	client = acp.New(acp.Launch{
		Command: agent.Command,
		Args:    agent.Args,
		Cwd:     cwd,
		Env:     agent.Profile.Env,
		Auth:    agent.Profile.Auth,
		Profile: agent.Profile,
	}, handlers)
	client.SetPolicy(protocol.PolicyUnattended)
	return client
}

var resolveJobAgent = resolveJobAgentDefault

func resolveJobAgentDefault(providerID string) (*detect.ResolvedAgent, error) {
	if resolved := detect.CachedResolved(providerID); resolved != nil {
		return resolved, nil
	}
	if resolved := detect.ResolveProfile(providerID); resolved != nil {
		return resolved, nil
	}
	return nil, fmt.Errorf("could not find an ACP CLI for %s", providerID)
}

func summarizeWithAgent(agent *detect.ResolvedAgent, cwd string, source string) (string, error) {
	var client *acp.Client
	var mu sync.Mutex
	var buf strings.Builder
	client = acp.New(acp.Launch{
		Command: agent.Command,
		Args:    agent.Args,
		Cwd:     cwd,
		Env:     agent.Profile.Env,
		Auth:    agent.Profile.Auth,
		Profile: agent.Profile,
	}, acp.Handlers{
		OnUpdate: func(update map[string]any, sessionID string) {
			if strValue(update["sessionUpdate"]) == "agent_message_chunk" {
				mu.Lock()
				buf.WriteString(extractChunkText(update["content"]))
				mu.Unlock()
			}
		},
		OnPermission: func(id int, params map[string]any, sessionID string) {
			if client != nil {
				if optionID := autoAllowOptionID(params); optionID != "" {
					client.Respond(id, map[string]any{"outcome": map[string]any{"outcome": "selected", "optionId": optionID}})
				} else {
					client.Respond(id, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
				}
			}
		},
		OnCursor: func(id *int, method string, params map[string]any, sessionID string) {
			if id != nil && client != nil {
				client.Respond(*id, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
			}
		},
	})
	client.SetPolicy(protocol.PolicyUnattended)
	if err := client.Start(); err != nil {
		return "", err
	}
	defer client.Stop()
	if err := client.Initialize(); err != nil {
		return "", err
	}
	if _, err := client.CreateSession(); err != nil {
		return "", err
	}
	timer := time.AfterFunc(60*time.Second, func() { client.Cancel() })
	defer timer.Stop()
	if _, err := client.Prompt("请把下面的定时任务历史执行记录压缩成简洁但信息完整的中长期记忆，保留任务目标、关键事实、已产出结果、未完成事项和用户偏好，不超过 4000 字符。只输出记忆正文。\n\n" + source); err != nil {
		return "", err
	}
	mu.Lock()
	defer mu.Unlock()
	return strings.TrimSpace(buf.String()), nil
}

func compactMemory(job CronJob, agent *detect.ResolvedAgent, cwd string, finalText string, historyChars int64) (string, int64) {
	source := strings.TrimSpace(job.Memory)
	for _, run := range job.Runs {
		if run.Skipped || strings.TrimSpace(run.FinalText) == "" {
			continue
		}
		text := strings.TrimSpace(run.FinalText)
		if len(text) > 3000 {
			text = text[:3000] + "…"
		}
		source += "\n\n[" + time.UnixMilli(run.At).In(time.Local).Format("2006-01-02 15:04") + "]\n" + text
	}
	if strings.TrimSpace(finalText) != "" {
		source += "\n\n[最近一次]\n" + finalText
	}
	if len(source) > 60000 {
		source = source[len(source)-60000:]
	}
	if summary, err := summarizeWithAgent(agent, cwd, source); err == nil && strings.TrimSpace(summary) != "" {
		summary = strings.TrimSpace(summary)
		if len(summary) > MaxMemoryChars {
			summary = summary[:MaxMemoryChars]
		}
		return summary, int64(len(summary))
	}
	// Deterministic fallback when the agent cannot summarize: keep the newest results.
	var kept []string
	total := 0
	for _, run := range job.Runs {
		text := strings.TrimSpace(run.FinalText)
		if text == "" {
			continue
		}
		if len(text) > 2000 {
			text = text[:2000]
		}
		if total+len(text) > MaxMemoryChars {
			break
		}
		kept = append(kept, text)
		total += len(text)
	}
	if strings.TrimSpace(finalText) != "" {
		trimmed := finalText
		if len(trimmed) > 2000 {
			trimmed = trimmed[:2000]
		}
		kept = append([]string{trimmed}, kept...)
	}
	memory := strings.Join(kept, "\n\n")
	if len(memory) > MaxMemoryChars {
		memory = memory[:MaxMemoryChars]
	}
	return memory, int64(len(memory))
}

// RunJob executes one scheduled or manual run, persisting every step and updating the job.
func RunJob(jobID, trigger, binary string) (RunRecord, error) {
	RecoverStaleRuns()
	release, ok := tryRunLock(jobID)
	if !ok {
		rec, err := StartRun(jobID, trigger)
		if err != nil {
			return RunRecord{}, err
		}
		now := time.Now().UnixMilli()
		rec.Running = false
		rec.Skipped = true
		rec.Error = "the previous run is still in progress"
		rec.FinishedAt = now
		rec.DurationMs = 0
		_ = FinishRun(rec, binary)
		return rec, nil
	}
	defer release()

	state, err := List()
	if err != nil {
		return RunRecord{}, err
	}
	var job *CronJob
	for i := range state.Crons {
		if state.Crons[i].ID == jobID {
			copy := state.Crons[i]
			job = &copy
			break
		}
	}
	if job == nil {
		return RunRecord{}, fmt.Errorf("scheduled task not found")
	}
	now := time.Now()
	if trigger == RunTriggerSchedule {
		if !job.Enabled {
			return RunRecord{}, nil
		}
		if job.ScheduleKind == ScheduleKindOnce {
			nowMs := now.UnixMilli()
			// launchd calendar entries repeat yearly; ignore early wakes and
			// missed occurrences instead of firing a year later.
			if nowMs < job.RunAt-2*60*1000 || nowMs > job.RunAt+onceMissedGraceMs {
				return RunRecord{}, nil
			}
		}
	}
	rec, err := StartRun(jobID, trigger)
	if err != nil {
		return RunRecord{}, err
	}
	cancelPath := runCancelPath(jobID, rec.ID)
	_ = os.Remove(cancelPath)
	defer os.Remove(cancelPath)

	agent, err := resolveJobAgent(job.ProviderID)
	if err != nil {
		rec.Running = false
		rec.Error = err.Error()
		rec.FinishedAt = time.Now().UnixMilli()
		rec.DurationMs = rec.FinishedAt - rec.StartedAt
		_ = FinishRun(rec, binary)
		return rec, nil
	}
	cwd := jobWorkspace(*job)
	if info, statErr := os.Stat(cwd); statErr != nil || !info.IsDir() {
		_ = os.MkdirAll(cwd, 0o755)
	}
	idleTimeout := runIdleTimeout()
	var lastActivity atomic.Int64
	touchActivity := func() { lastActivity.Store(time.Now().UnixNano()) }
	var recorderRef *runRecorder
	client := makeACPClient(agent, cwd, &recorderRef, touchActivity)
	recorder := newRunRecorder(rec)
	recorderRef = recorder
	if err := client.Start(); err != nil {
		rec.Running = false
		rec.Error = err.Error()
		rec.FinishedAt = time.Now().UnixMilli()
		rec.DurationMs = rec.FinishedAt - rec.StartedAt
		_ = FinishRun(rec, binary)
		return rec, nil
	}
	defer client.Stop()
	if err := client.Initialize(); err != nil {
		rec.Running = false
		rec.Error = err.Error()
		rec.FinishedAt = time.Now().UnixMilli()
		rec.DurationMs = rec.FinishedAt - rec.StartedAt
		_ = FinishRun(rec, binary)
		return rec, nil
	}

	freshWithContext := false
	sessionID := ""
	if job.SessionID != "" && job.SessionAgent == job.ProviderID {
		opened, err := client.UseSession(job.SessionID)
		if err != nil {
			log.Log("automation session load failed: " + err.Error())
		}
		sessionID = opened.SessionID
		if sessionID == "" {
			sessionID = client.GetSessionID()
		}
		if opened.Created {
			freshWithContext = true
		}
	} else {
		opened, err := client.CreateSession()
		if err != nil {
			rec.Running = false
			rec.Error = err.Error()
			rec.FinishedAt = time.Now().UnixMilli()
			rec.DurationMs = rec.FinishedAt - rec.StartedAt
			_ = FinishRun(rec, binary)
			return rec, nil
		}
		sessionID = opened.SessionID
		if sessionID == "" {
			sessionID = client.GetSessionID()
		}
		freshWithContext = true
	}
	if job.ModelID != "" {
		if _, err := client.SetModel(job.ModelID, "model"); err != nil {
			log.Log("automation model not applied: " + err.Error())
		}
	}
	handoff := ""
	if freshWithContext {
		handoff = buildHandoff(*job)
	}
	prompt := buildRunPrompt(*job, handoff)
	if preamble := connectors.PromptPreamble(paths.RuntimeBinaryPath(), agent.Profile.Name, job.ModelID); strings.TrimSpace(preamble) != "" {
		prompt = preamble + "\n\n" + prompt
	}

	var timerMu sync.Mutex
	timedOut := false
	stopped := false
	stopCh := make(chan struct{})
	var stopOnce sync.Once
	cancelRun := func() {
		stopOnce.Do(func() {
			timerMu.Lock()
			stopped = true
			timerMu.Unlock()
			client.Cancel()
			time.AfterFunc(3*time.Second, func() { client.Stop() })
		})
	}
	registerActiveRun(jobID, rec.ID, cancelRun)
	defer unregisterActiveRun(jobID, rec.ID)
	go func() {
		ticker := time.NewTicker(200 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stopCh:
				return
			case <-ticker.C:
				if _, err := os.Stat(cancelPath); err == nil {
					cancelRun()
					return
				}
			}
		}
	}()
	defer close(stopCh)
	if _, err := os.Stat(cancelPath); err == nil {
		cancelRun()
	}

	touchActivity()
	watchStop := make(chan struct{})
	watchDone := make(chan struct{})
	go func() {
		defer close(watchDone)
		interval := idleTimeout / 4
		if interval > 15*time.Second {
			interval = 15 * time.Second
		}
		if interval < 20*time.Millisecond {
			interval = 20 * time.Millisecond
		}
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-watchStop:
				return
			case <-ticker.C:
				if time.Since(time.Unix(0, lastActivity.Load())) < idleTimeout {
					continue
				}
				timerMu.Lock()
				if stopped {
					timerMu.Unlock()
					return
				}
				timedOut = true
				timerMu.Unlock()
				client.Cancel()
				time.AfterFunc(3*time.Second, func() { client.Stop() })
				return
			}
		}
	}()
	timerMu.Lock()
	alreadyStopped := stopped
	timerMu.Unlock()
	var promptStop string
	var promptErr error
	if alreadyStopped {
		promptErr = errors.New("run interrupted")
	} else {
		promptStop, promptErr = client.Prompt(prompt)
	}
	close(watchStop)
	<-watchDone
	timerMu.Lock()
	wasTimeout := timedOut
	wasStopped := stopped
	timerMu.Unlock()

	snapshot := recorder.snapshot()
	snapshot.Running = false
	snapshot.FinishedAt = time.Now().UnixMilli()
	snapshot.DurationMs = snapshot.FinishedAt - snapshot.StartedAt
	snapshot.FinalText = recorder.finalText()
	if wasStopped {
		snapshot.Error = "run interrupted"
		snapshot.OK = false
	} else if wasTimeout && (promptErr != nil || promptStop == "cancelled") {
		snapshot.Error = "execution timed out"
		snapshot.OK = false
	} else if promptErr != nil {
		snapshot.Error = promptErr.Error()
		snapshot.OK = false
	} else {
		snapshot.OK = true
	}
	snapshot.SessionID = sessionID
	snapshot.SessionProvider = job.ProviderID
	historyChars := job.HistoryChars + int64(len(prompt)+len(snapshot.FinalText))
	if historyChars > historyBudgetChars {
		job.Runs = append([]RunSummary{summaryOf(snapshot)}, job.Runs...)
		memory, chars := compactMemory(*job, agent, cwd, snapshot.FinalText, historyChars)
		snapshot.Memory = memory
		snapshot.HistoryChars = chars
		snapshot.SessionID = ""
		snapshot.SessionProvider = ""
		snapshot.ClearSession = true
	} else {
		snapshot.HistoryChars = historyChars
		if job.Memory != "" {
			snapshot.Memory = job.Memory
		}
	}
	if err := FinishRun(snapshot, binary); err != nil {
		log.Log("automation finish run failed: " + err.Error())
		return snapshot, err
	}
	if snapshot.Error != "" {
		log.Log("automation run failed: " + snapshot.Error)
	}
	notify := job.NotifyConfig()
	if err := connectors.NotifyCronResult(connectors.CronNotification{
		TaskName:     job.Name,
		OK:           snapshot.OK,
		Summary:      snapshot.FinalText,
		ErrorText:    snapshot.Error,
		Schedule:     DescribeJobSchedule(*job),
		StartedAt:    snapshot.StartedAt,
		Duration:     snapshot.DurationMs,
		DisableBot:   !notify.Bot,
		GroupChatIDs: notify.GroupChatIDs,
	}); err != nil {
		log.Log("automation Feishu notification failed: " + err.Error())
	}
	return snapshot, nil
}

type activeRunHandle struct {
	runID string
	stop  func()
}

var activeRuns = struct {
	sync.Mutex
	byJob map[string]*activeRunHandle
}{byJob: map[string]*activeRunHandle{}}

func registerActiveRun(jobID, runID string, stop func()) {
	activeRuns.Lock()
	activeRuns.byJob[jobID] = &activeRunHandle{runID: runID, stop: stop}
	activeRuns.Unlock()
}

func unregisterActiveRun(jobID, runID string) {
	activeRuns.Lock()
	if handle := activeRuns.byJob[jobID]; handle != nil && handle.runID == runID {
		delete(activeRuns.byJob, jobID)
	}
	activeRuns.Unlock()
}

// StopRun asks a running job to cancel. In-process runs are signalled directly; runs
// started by the OS scheduler are stopped through a cancel marker polled by the runner.
func StopRun(jobID, runID string) error {
	jobID = strings.TrimSpace(jobID)
	runID = strings.TrimSpace(runID)
	if jobID == "" || runID == "" {
		return fmt.Errorf("missing payload")
	}
	rec, err := ReadRun(jobID, runID)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	if !rec.Running {
		return nil
	}
	path := runCancelPath(jobID, runID)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(path, []byte(time.Now().Format(time.RFC3339Nano)), 0o600); err != nil {
		return err
	}
	activeRuns.Lock()
	handle := activeRuns.byJob[jobID]
	activeRuns.Unlock()
	if handle != nil && handle.runID == runID {
		handle.stop()
	}
	return nil
}

// RunScheduled is the OS scheduler entry point; errors are logged and returned.
func RunScheduled(jobID string) error {
	_, err := RunJob(jobID, RunTriggerSchedule, "")
	return err
}

var _ = errors.New
