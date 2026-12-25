package automation

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

func Dir() string                { return filepath.Join(paths.SidebarHome(), "automation") }
func CronsPath() string          { return filepath.Join(Dir(), "crons.json") }
func QuicksPath() string         { return filepath.Join(Dir(), "quicks.json") }
func RunsDir() string            { return filepath.Join(Dir(), "runs") }
func RunDir(jobID string) string { return filepath.Join(RunsDir(), safeID(jobID)) }
func RunPath(jobID, runID string) string {
	return filepath.Join(RunDir(jobID), safeID(runID)+".json")
}
func LocksDir() string          { return filepath.Join(Dir(), "locks") }
func LastSelectionPath() string { return filepath.Join(Dir(), "last-selection.json") }

type LastSelection struct {
	ProviderID string `json:"providerId"`
	ModelID    string `json:"modelId,omitempty"`
}

func safeID(id string) string {
	var b strings.Builder
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "invalid"
	}
	return b.String()
}

func newID() string {
	var raw [12]byte
	if _, err := rand.Read(raw[:]); err == nil {
		return hex.EncodeToString(raw[:])
	}
	return fmt.Sprintf("%x", time.Now().UnixNano())
}

func withStoreLock(fn func() error) error {
	return withDirLock(filepath.Join(Dir(), "state.lock"), fn)
}

// withDirLock serializes cross-process store access with an atomic mkdir lock.
func withDirLock(lockPath string, fn func() error) error {
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o755); err != nil {
		return err
	}
	deadline := time.Now().Add(20 * time.Second)
	for {
		err := os.Mkdir(lockPath, 0o700)
		if err == nil {
			defer os.RemoveAll(lockPath)
			return fn()
		}
		if !os.IsExist(err) {
			return err
		}
		if info, statErr := os.Stat(lockPath); statErr == nil && time.Since(info.ModTime()) > 30*time.Minute {
			_ = os.RemoveAll(lockPath)
			continue
		}
		if time.Now().After(deadline) {
			return errors.New("automation store is busy")
		}
		time.Sleep(25 * time.Millisecond)
	}
}

func loadState() (State, error) {
	var state State
	if raw, err := os.ReadFile(CronsPath()); err == nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, &state.Crons); err != nil {
			return state, fmt.Errorf("read crons.json: %w", err)
		}
	} else if err != nil && !os.IsNotExist(err) {
		return state, err
	}
	if raw, err := os.ReadFile(QuicksPath()); err == nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, &state.Quicks); err != nil {
			return state, fmt.Errorf("read quicks.json: %w", err)
		}
	} else if err != nil && !os.IsNotExist(err) {
		return state, err
	}
	if state.Crons == nil {
		state.Crons = []CronJob{}
	}
	if state.Quicks == nil {
		state.Quicks = []QuickCommand{}
	}
	return state, nil
}

func writeJSONAtomic(path string, value any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(append(raw, '\n')); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(name, 0o600); err != nil {
		return err
	}
	return os.Rename(name, path)
}

func saveCrons(crons []CronJob) error {
	if crons == nil {
		crons = []CronJob{}
	}
	return writeJSONAtomic(CronsPath(), crons)
}

func saveQuicks(quicks []QuickCommand) error {
	if quicks == nil {
		quicks = []QuickCommand{}
	}
	return writeJSONAtomic(QuicksPath(), quicks)
}

// List returns a consistent copy of the automation state.
func List() (State, error) {
	state, err := loadState()
	if err != nil {
		return State{}, err
	}
	for i := range state.Crons {
		if state.Crons[i].Runs == nil {
			state.Crons[i].Runs = []RunSummary{}
		}
		sort.SliceStable(state.Crons[i].Runs, func(a, b int) bool {
			return state.Crons[i].Runs[a].At > state.Crons[i].Runs[b].At
		})
	}
	return state, nil
}

func SaveLastSelection(providerID, modelID string) error {
	providerID = strings.TrimSpace(providerID)
	modelID = strings.TrimSpace(modelID)
	if providerID == "" {
		return nil
	}
	current, _ := LastSelectionValue()
	if current.ProviderID == providerID && current.ModelID == modelID {
		return nil
	}
	return writeJSONAtomic(LastSelectionPath(), LastSelection{ProviderID: providerID, ModelID: modelID})
}

func LastSelectionValue() (LastSelection, error) {
	var value LastSelection
	raw, err := os.ReadFile(LastSelectionPath())
	if err != nil {
		return value, err
	}
	if err := json.Unmarshal(raw, &value); err != nil {
		return LastSelection{}, err
	}
	return value, nil
}

// SaveCron creates or updates a job and synchronizes its OS-level schedule.
func SaveCron(input CronJob, binary string) (CronJob, error) {
	var saved CronJob
	err := withStoreLock(func() error {
		state, err := loadState()
		if err != nil {
			return err
		}
		now := nowMs()
		if input.ID == "" {
			input.ID = newID()
			input.CreatedAt = now
			input.Runs = []RunSummary{}
		}
		index := -1
		for i := range state.Crons {
			if state.Crons[i].ID == input.ID {
				index = i
				break
			}
		}
		existing := CronJob{}
		if index >= 0 {
			existing = state.Crons[index]
			input.CreatedAt = existing.CreatedAt
			if input.ProviderID == existing.ProviderID && input.ModelID == existing.ModelID {
				input.SessionID = existing.SessionID
				input.SessionAgent = existing.SessionAgent
				input.Memory = existing.Memory
				input.HistoryChars = existing.HistoryChars
			} else {
				// The agent/model changed: keep the memory but start a fresh ACP session.
				input.SessionID = ""
				input.SessionAgent = ""
				input.Memory = existing.Memory
				input.HistoryChars = existing.HistoryChars
			}
			input.Runs = existing.Runs
			input.RunCount = existing.RunCount
			input.LastRunAt = existing.LastRunAt
			input.LastRunStatus = existing.LastRunStatus
			input.LastError = existing.LastError
		}
		if input.Workspace == "" {
			input.Workspace = defaultWorkspace()
		}
		if err := ValidateCronJob(&input, now); err != nil {
			return err
		}
		input.UpdatedAt = now
		sched := Scheduler{Binary: binary}
		if input.Enabled {
			if err := sched.Register(input); err != nil {
				return err
			}
		} else {
			_ = sched.Unregister(input.ID)
		}
		if index >= 0 {
			state.Crons[index] = input
		} else {
			state.Crons = append(state.Crons, input)
		}
		if err := saveCrons(state.Crons); err != nil {
			return err
		}
		saved = input
		return nil
	})
	return saved, err
}

func defaultWorkspace() string {
	if cwd, err := os.Getwd(); err == nil && cwd != "" {
		if info, err := os.Stat(cwd); err == nil && info.IsDir() {
			return cwd
		}
	}
	return paths.WorkspaceDir()
}

// DeleteCron removes the job, its runs directory, and its OS schedule.
func DeleteCron(id, binary string) error {
	return withStoreLock(func() error {
		state, err := loadState()
		if err != nil {
			return err
		}
		index := -1
		for i := range state.Crons {
			if state.Crons[i].ID == id {
				index = i
				break
			}
		}
		if index < 0 {
			return fmt.Errorf("scheduled task not found")
		}
		sched := Scheduler{Binary: binary}
		_ = sched.Unregister(id)
		state.Crons = append(state.Crons[:index], state.Crons[index+1:]...)
		if err := saveCrons(state.Crons); err != nil {
			return err
		}
		_ = os.RemoveAll(RunDir(id))
		return nil
	})
}

func SetCronEnabled(id string, enabled bool, binary string) error {
	return withStoreLock(func() error {
		state, err := loadState()
		if err != nil {
			return err
		}
		for i := range state.Crons {
			if state.Crons[i].ID != id {
				continue
			}
			job := state.Crons[i]
			job.Enabled = enabled
			job.UpdatedAt = nowMs()
			if err := ValidateCronJob(&job, nowMs()); err != nil {
				return err
			}
			sched := Scheduler{Binary: binary}
			if enabled {
				if err := sched.Register(job); err != nil {
					return err
				}
			} else {
				_ = sched.Unregister(job.ID)
			}
			state.Crons[i] = job
			return saveCrons(state.Crons)
		}
		return fmt.Errorf("scheduled task not found")
	})
}

func SaveQuick(input QuickCommand) (QuickCommand, error) {
	var saved QuickCommand
	err := withStoreLock(func() error {
		state, err := loadState()
		if err != nil {
			return err
		}
		now := nowMs()
		if input.ID == "" {
			input.ID = newID()
			input.CreatedAt = now
		}
		if err := ValidateQuick(&input, state.Quicks); err != nil {
			return err
		}
		input.UpdatedAt = now
		found := false
		for i := range state.Quicks {
			if state.Quicks[i].ID == input.ID {
				input.CreatedAt = state.Quicks[i].CreatedAt
				state.Quicks[i] = input
				found = true
				break
			}
		}
		if !found {
			state.Quicks = append(state.Quicks, input)
		}
		if err := saveQuicks(state.Quicks); err != nil {
			return err
		}
		saved = input
		return nil
	})
	return saved, err
}

func DeleteQuick(id string) error {
	return withStoreLock(func() error {
		state, err := loadState()
		if err != nil {
			return err
		}
		index := -1
		for i := range state.Quicks {
			if state.Quicks[i].ID == id {
				index = i
				break
			}
		}
		if index < 0 {
			return fmt.Errorf("quick command not found")
		}
		state.Quicks = append(state.Quicks[:index], state.Quicks[index+1:]...)
		return saveQuicks(state.Quicks)
	})
}

func SetQuickEnabled(id string, enabled bool) error {
	return withStoreLock(func() error {
		state, err := loadState()
		if err != nil {
			return err
		}
		for i := range state.Quicks {
			if state.Quicks[i].ID == id {
				state.Quicks[i].Enabled = enabled
				state.Quicks[i].UpdatedAt = nowMs()
				return saveQuicks(state.Quicks)
			}
		}
		return fmt.Errorf("quick command not found")
	})
}

// StartRun appends a running placeholder summary and writes the initial run file.
func StartRun(jobID, trigger string) (RunRecord, error) {
	var record RunRecord
	err := withStoreLock(func() error {
		state, err := loadState()
		if err != nil {
			return err
		}
		index := -1
		for i := range state.Crons {
			if state.Crons[i].ID == jobID {
				index = i
				break
			}
		}
		if index < 0 {
			return fmt.Errorf("scheduled task not found")
		}
		now := nowMs()
		record = RunRecord{
			ID:        newID(),
			JobID:     jobID,
			JobName:   state.Crons[index].Name,
			Prompt:    state.Crons[index].Prompt,
			Trigger:   trigger,
			At:        now,
			StartedAt: now,
			Running:   true,
			Events:    []RunEvent{},
		}
		summary := RunSummary{ID: record.ID, At: now, StartedAt: now, Trigger: trigger, Running: true}
		state.Crons[index].Runs = append([]RunSummary{summary}, state.Crons[index].Runs...)
		if len(state.Crons[index].Runs) > RunHistoryLimit {
			state.Crons[index].Runs = state.Crons[index].Runs[:RunHistoryLimit]
		}
		state.Crons[index].LastRunStatus = "running"
		state.Crons[index].LastRunAt = now
		state.Crons[index].LastError = ""
		if err := saveCrons(state.Crons); err != nil {
			return err
		}
		if err := writeJSONAtomic(RunPath(jobID, record.ID), record); err != nil {
			return err
		}
		return nil
	})
	return record, err
}

// SaveRunProgress writes the run file without touching the job summary.
func SaveRunProgress(record RunRecord) error {
	return writeJSONAtomic(RunPath(record.JobID, record.ID), record)
}

// FinishRun updates the run file and the job summary (including one-time cleanup).
func FinishRun(record RunRecord, binary string) error {
	return withStoreLock(func() error {
		state, err := loadState()
		if err != nil {
			return err
		}
		index := -1
		for i := range state.Crons {
			if state.Crons[i].ID == record.JobID {
				index = i
				break
			}
		}
		if index >= 0 {
			job := &state.Crons[index]
			summary := summaryOf(record)
			replaced := false
			for i := range job.Runs {
				if job.Runs[i].ID == record.ID {
					job.Runs[i] = summary
					replaced = true
					break
				}
			}
			if !replaced {
				job.Runs = append([]RunSummary{summary}, job.Runs...)
				if len(job.Runs) > RunHistoryLimit {
					job.Runs = job.Runs[:RunHistoryLimit]
				}
			}
			if record.Skipped {
				job.LastError = record.Error
			} else {
				job.RunCount++
				job.LastRunAt = record.At
				if record.OK {
					job.LastRunStatus = "ok"
					job.LastError = ""
				} else {
					job.LastRunStatus = "failed"
					job.LastError = record.Error
				}
			}
			if record.ClearSession {
				job.SessionID = ""
				job.SessionAgent = ""
			} else if record.SessionID != "" {
				job.SessionID = record.SessionID
				job.SessionAgent = record.SessionProvider
			}
			if record.Memory != "" {
				job.Memory = record.Memory
			}
			if record.HistoryChars > 0 {
				job.HistoryChars = record.HistoryChars
			}
			if record.OK && job.ScheduleKind == ScheduleKindOnce {
				job.Enabled = false
				_ = Scheduler{Binary: binary}.Unregister(job.ID)
			}
			job.UpdatedAt = nowMs()
			if err := saveCrons(state.Crons); err != nil {
				return err
			}
		}
		return writeJSONAtomic(RunPath(record.JobID, record.ID), record)
	})
}

func summaryOf(rec RunRecord) RunSummary {
	return RunSummary{
		ID:         rec.ID,
		At:         rec.At,
		StartedAt:  rec.StartedAt,
		FinishedAt: rec.FinishedAt,
		Trigger:    rec.Trigger,
		Running:    rec.Running,
		OK:         rec.OK,
		Skipped:    rec.Skipped,
		Error:      rec.Error,
		DurationMs: rec.DurationMs,
		FinalText:  rec.FinalText,
	}
}

func ReadRun(jobID, runID string) (RunRecord, error) {
	var record RunRecord
	raw, err := os.ReadFile(RunPath(jobID, runID))
	if err != nil {
		return record, err
	}
	if err := json.Unmarshal(raw, &record); err != nil {
		return record, err
	}
	if record.Events == nil {
		record.Events = []RunEvent{}
	}
	return record, nil
}

// Signature is a cheap change detector used by the host watcher.
func Signature() string {
	var b strings.Builder
	_ = filepath.WalkDir(Dir(), func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if d.Name() == "locks" || strings.HasSuffix(d.Name(), ".lock") {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasPrefix(d.Name(), ".tmp-") || strings.HasSuffix(d.Name(), ".lock") {
			return nil
		}
		if info, err := d.Info(); err == nil {
			fmt.Fprintf(&b, "%s:%d:%d;", path, info.Size(), info.ModTime().UnixNano())
		}
		return nil
	})
	return b.String()
}
