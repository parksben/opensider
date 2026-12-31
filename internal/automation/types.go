package automation

import (
	"fmt"
	"strings"
	"time"
	"unicode"
)

const (
	ScheduleKindCron = "cron"
	ScheduleKindOnce = "once"

	RunTriggerSchedule = "schedule"
	RunTriggerManual   = "manual"
	RunTriggerCatchup  = "catchup"

	RunHistoryLimit = 50
	MaxMemoryChars  = 24000
)

// CronNotificationConfig controls where a scheduled-task result is pushed.
type CronNotificationConfig struct {
	Bot          bool     `json:"bot"`
	Groups       bool     `json:"groups,omitempty"`
	GroupChatIDs []string `json:"groupChatIds,omitempty"`
}

// CronJob is one user-managed scheduled task.
type CronJob struct {
	ID            string                  `json:"id"`
	Name          string                  `json:"name"`
	Prompt        string                  `json:"prompt"`
	ScheduleKind  string                  `json:"scheduleKind"`
	Cron          string                  `json:"cron,omitempty"`
	RunAt         int64                   `json:"runAt,omitempty"`
	Enabled       bool                    `json:"enabled"`
	ProviderID    string                  `json:"providerId"`
	ModelID       string                  `json:"modelId,omitempty"`
	Workspace     string                  `json:"workspace,omitempty"`
	CreatedAt     int64                   `json:"createdAt"`
	UpdatedAt     int64                   `json:"updatedAt"`
	SessionID     string                  `json:"sessionId,omitempty"`
	SessionAgent  string                  `json:"sessionProvider,omitempty"`
	Memory        string                  `json:"memory,omitempty"`
	HistoryChars  int64                   `json:"historyChars,omitempty"`
	RunCount      int                     `json:"runCount"`
	LastRunAt     int64                   `json:"lastRunAt,omitempty"`
	LastRunStatus string                  `json:"lastRunStatus,omitempty"`
	LastError     string                  `json:"lastError,omitempty"`
	NextRunAt     int64                   `json:"nextRunAt,omitempty"`
	Notify        *CronNotificationConfig `json:"notify,omitempty"`
	Runs          []RunSummary            `json:"runs"`
}

// RunSummary is the lightweight run entry stored on a job.
type RunSummary struct {
	ID         string `json:"id"`
	At         int64  `json:"at"`
	StartedAt  int64  `json:"startedAt,omitempty"`
	FinishedAt int64  `json:"finishedAt,omitempty"`
	Trigger    string `json:"trigger,omitempty"`
	Running    bool   `json:"running,omitempty"`
	OK         bool   `json:"ok,omitempty"`
	Skipped    bool   `json:"skipped,omitempty"`
	Error      string `json:"error,omitempty"`
	DurationMs int64  `json:"durationMs,omitempty"`
	FinalText  string `json:"finalText,omitempty"`
}

// RunEvent is one step in a task execution. Consecutive text chunks are merged into one event.
type RunEvent struct {
	Kind       string `json:"kind"` // text | tool | status | error
	At         int64  `json:"at"`
	Text       string `json:"text,omitempty"`
	Title      string `json:"title,omitempty"`
	Status     string `json:"status,omitempty"`
	ToolCallID string `json:"toolCallId,omitempty"`
	ToolName   string `json:"toolName,omitempty"`
	Detail     string `json:"detail,omitempty"`
}

// RunRecord is the full persisted process/result of one run.
type RunRecord struct {
	ID         string     `json:"id"`
	JobID      string     `json:"jobId"`
	JobName    string     `json:"jobName,omitempty"`
	Prompt     string     `json:"prompt,omitempty"`
	Trigger    string     `json:"trigger,omitempty"`
	At         int64      `json:"at"`
	StartedAt  int64      `json:"startedAt,omitempty"`
	FinishedAt int64      `json:"finishedAt,omitempty"`
	Running    bool       `json:"running,omitempty"`
	OK         bool       `json:"ok,omitempty"`
	Skipped    bool       `json:"skipped,omitempty"`
	Error      string     `json:"error,omitempty"`
	DurationMs int64      `json:"durationMs,omitempty"`
	FinalText  string     `json:"finalText,omitempty"`
	Events     []RunEvent `json:"events"`

	SessionID       string `json:"-"`
	SessionProvider string `json:"-"`
	Memory          string `json:"-"`
	HistoryChars    int64  `json:"-"`
	ClearSession    bool   `json:"-"`
}

// QuickCommand is a reusable prompt snippet inserted as a # chip.
type QuickCommand struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Content    string `json:"content"`
	Enabled    bool   `json:"enabled"`
	CreatedAt  int64  `json:"createdAt"`
	UpdatedAt  int64  `json:"updatedAt"`
	LastUsedAt int64  `json:"lastUsedAt,omitempty"`
}

// State is the full automation state pushed to the UI.
type State struct {
	Crons         []CronJob      `json:"crons"`
	Quicks        []QuickCommand `json:"quicks"`
	HasUnseenRuns bool           `json:"hasUnseenRuns"`
}

// ValidateCronJob validates and normalizes one job. nowMs is used for one-time future checks.
func ValidateCronJob(job *CronJob, nowMs int64) error {
	job.Name = strings.TrimSpace(job.Name)
	job.Prompt = strings.TrimSpace(job.Prompt)
	job.Cron = strings.TrimSpace(job.Cron)
	job.ProviderID = strings.TrimSpace(job.ProviderID)
	job.ModelID = strings.TrimSpace(job.ModelID)
	job.Workspace = strings.TrimSpace(job.Workspace)
	if job.Notify == nil {
		job.Notify = &CronNotificationConfig{Bot: true}
	} else {
		normalized := job.NotifyConfig()
		job.Notify = &normalized
	}
	if job.Name == "" {
		return fmt.Errorf("name is required")
	}
	if len(job.Name) > 120 {
		return fmt.Errorf("name is too long (max 120)")
	}
	if job.Prompt == "" {
		return fmt.Errorf("prompt is required")
	}
	if job.ProviderID == "" {
		return fmt.Errorf("agent is required")
	}
	switch job.ScheduleKind {
	case ScheduleKindOnce:
		if job.RunAt <= 0 {
			return fmt.Errorf("one-time time is required")
		}
		if job.Enabled && nowMs > 0 && job.RunAt <= nowMs {
			return fmt.Errorf("one-time time must be in the future")
		}
		job.Cron = ""
	case ScheduleKindCron:
		spec, err := ParseCron(job.Cron)
		if err != nil {
			return err
		}
		job.Cron = spec.Raw
		job.RunAt = 0
	default:
		return fmt.Errorf("invalid schedule kind")
	}
	return nil
}

func normalizeGroupChatIDs(ids []string) []string {
	out := make([]string, 0, len(ids))
	seen := map[string]bool{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

// NotifyConfig returns the effective notification settings for this job. Jobs written
// before notification settings existed default to bot-only delivery.
func (j CronJob) NotifyConfig() CronNotificationConfig {
	if j.Notify == nil {
		return CronNotificationConfig{Bot: true}
	}
	cfg := *j.Notify
	cfg.GroupChatIDs = normalizeGroupChatIDs(cfg.GroupChatIDs)
	if !cfg.Groups {
		cfg.GroupChatIDs = nil
	}
	return cfg
}

func cloneCronNotification(cfg *CronNotificationConfig) *CronNotificationConfig {
	if cfg == nil {
		return nil
	}
	copy := *cfg
	copy.GroupChatIDs = append([]string(nil), cfg.GroupChatIDs...)
	return &copy
}

// ValidateQuick validates and normalizes a quick command against the other existing entries.
func ValidateQuick(current *QuickCommand, existing []QuickCommand) error {
	current.Name = strings.TrimSpace(current.Name)
	current.Content = strings.TrimSpace(current.Content)
	if current.Name == "" {
		return fmt.Errorf("name is required")
	}
	if strings.HasPrefix(current.Name, "#") {
		return fmt.Errorf("name must not start with #")
	}
	if len([]rune(current.Name)) > 64 {
		return fmt.Errorf("name is too long (max 64)")
	}
	for _, r := range current.Name {
		if unicode.IsSpace(r) || r == '#' {
			return fmt.Errorf("name must be a single word without spaces or #")
		}
	}
	if current.Content == "" {
		return fmt.Errorf("content is required")
	}
	key := strings.ToLower(current.Name)
	for _, item := range existing {
		if item.ID == current.ID {
			continue
		}
		if strings.ToLower(item.Name) == key {
			return fmt.Errorf("a quick command named %q already exists", item.Name)
		}
	}
	return nil
}

func nowMs() int64 { return time.Now().UnixMilli() }
