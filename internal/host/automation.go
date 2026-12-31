package host

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/parksben/opensider/internal/automation"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/protocol"
)

type automationCronInput struct {
	ID           string                             `json:"id"`
	Name         string                             `json:"name"`
	Prompt       string                             `json:"prompt"`
	ScheduleKind string                             `json:"scheduleKind"`
	Cron         string                             `json:"cron"`
	RunAt        int64                              `json:"runAt"`
	Enabled      bool                               `json:"enabled"`
	ProviderID   string                             `json:"providerId"`
	ModelID      string                             `json:"modelId"`
	Workspace    string                             `json:"workspace"`
	Notify       *automation.CronNotificationConfig `json:"notify,omitempty"`
}

type automationQuickInput struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Content string `json:"content"`
	Enabled bool   `json:"enabled"`
}

func decodeAutomationInput[T any](raw any) (T, error) {
	var out T
	if raw == nil {
		return out, fmt.Errorf("missing payload")
	}
	bytes, err := json.Marshal(raw)
	if err != nil {
		return out, err
	}
	if err := json.Unmarshal(bytes, &out); err != nil {
		return out, err
	}
	return out, nil
}

func enrichCrons(crons []automation.CronJob) []automation.CronJob {
	now := time.Now()
	for i := range crons {
		crons[i].NextRunAt = 0
		if crons[i].Enabled {
			if next, ok := automation.NextRun(crons[i], now); ok {
				crons[i].NextRunAt = next
			}
		}
	}
	return crons
}

func (h *Host) automationExtras() map[string]any {
	h.mu.Lock()
	agents := append([]protocol.AgentInfo{}, h.lastAgents...)
	models := append([]protocol.AgentModel{}, h.catalog.Models...)
	current := ""
	if h.currentAgent != nil {
		current = h.currentAgent.Profile.ID
	}
	h.mu.Unlock()
	agents = enabledAgentInfos(decorateAgentInfos(agents))
	extras := map[string]any{
		"agents":            agents,
		"models":            models,
		"currentProviderId": current,
		"workspace":         paths.WorkspaceDir(),
	}
	if selection, err := automation.LastSelectionValue(); err == nil {
		extras["defaults"] = map[string]any{"providerId": selection.ProviderID, "modelId": selection.ModelID}
	}
	return extras
}

func addAutomationExtras(msg map[string]any, extras map[string]any) {
	for key, value := range extras {
		msg[key] = value
	}
}

func (h *Host) sendAutomationState(requestID, savedID, errText string) {
	state, err := automation.List()
	if err != nil && errText == "" {
		errText = err.Error()
	}
	msg := map[string]any{
		"type":          "automation.state",
		"crons":         enrichCrons(state.Crons),
		"quicks":        emptyIfNilQuicks(state.Quicks),
		"hasUnseenRuns": state.HasUnseenRuns,
	}
	if requestID != "" {
		msg["requestId"] = requestID
	}
	if savedID != "" {
		msg["savedId"] = savedID
	}
	addAutomationExtras(msg, h.automationExtras())
	if errText != "" {
		msg["error"] = errText
	}
	h.send(msg)
}

func emptyIfNilCrons(items []automation.CronJob) []automation.CronJob {
	if items == nil {
		return []automation.CronJob{}
	}
	return items
}

func emptyIfNilQuicks(items []automation.QuickCommand) []automation.QuickCommand {
	if items == nil {
		return []automation.QuickCommand{}
	}
	return items
}

func (h *Host) initAutomation() {
	state, err := automation.List()
	if err != nil {
		log.Log("automation load failed: " + err.Error())
	} else if err := (automation.Scheduler{Binary: automation.HostBinary()}).Sync(state.Crons); err != nil {
		log.Log("automation schedule sync failed: " + err.Error())
	}
	go h.watchAutomation()
}

func (h *Host) watchAutomation() {
	last := automation.Signature()
	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		sig := automation.Signature()
		if sig == last {
			continue
		}
		last = sig
		h.sendAutomationState("", "", "")
	}
}

func (h *Host) handleAutomationList(msg map[string]any) {
	state, err := automation.List()
	requestID := str(msg["requestId"])
	if err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	reply := map[string]any{
		"type":          "automation.state",
		"crons":         enrichCrons(state.Crons),
		"quicks":        emptyIfNilQuicks(state.Quicks),
		"hasUnseenRuns": state.HasUnseenRuns,
	}
	addAutomationExtras(reply, h.automationExtras())
	if requestID != "" {
		reply["requestId"] = requestID
	}
	h.send(reply)
}

func (h *Host) handleAutomationCronSave(msg map[string]any) {
	requestID := str(msg["requestId"])
	input, err := decodeAutomationInput[automationCronInput](msg["job"])
	if err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	job := automation.CronJob{
		ID: input.ID, Name: input.Name, Prompt: input.Prompt, ScheduleKind: input.ScheduleKind,
		Cron: input.Cron, RunAt: input.RunAt, Enabled: input.Enabled,
		ProviderID: input.ProviderID, ModelID: input.ModelID, Workspace: input.Workspace,
		Notify: input.Notify,
	}
	if job.Workspace == "" {
		job.Workspace = paths.WorkspaceDir()
	}
	saved, err := automation.SaveCron(job, automation.HostBinary())
	if err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	h.sendAutomationState(requestID, saved.ID, "")
}

func (h *Host) handleAutomationCronDelete(msg map[string]any) {
	requestID := str(msg["requestId"])
	if err := automation.DeleteCron(str(msg["id"]), automation.HostBinary()); err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	h.sendAutomationState(requestID, "", "")
}

func (h *Host) handleAutomationCronSetEnabled(msg map[string]any) {
	requestID := str(msg["requestId"])
	enabled, _ := msg["enabled"].(bool)
	if err := automation.SetCronEnabled(str(msg["id"]), enabled, automation.HostBinary()); err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	h.sendAutomationState(requestID, "", "")
}

func (h *Host) handleAutomationCronsMarkViewed(msg map[string]any) {
	requestID := str(msg["requestId"])
	if err := automation.MarkRunsViewed(); err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	h.sendAutomationState(requestID, "", "")
}

func (h *Host) handleAutomationCronRun(msg map[string]any) {
	requestID := str(msg["requestId"])
	id := str(msg["id"])
	if id == "" {
		h.sendAutomationState(requestID, "", "missing job id")
		return
	}
	h.sendAutomationState(requestID, "", "")
	go func() {
		if _, err := automation.RunJob(id, automation.RunTriggerManual, automation.HostBinary()); err != nil {
			log.Log("automation manual run failed: " + err.Error())
		}
		h.sendAutomationState("", "", "")
	}()
}

func (h *Host) handleAutomationRunStop(msg map[string]any) {
	requestID := str(msg["requestId"])
	if err := automation.StopRun(str(msg["jobId"]), str(msg["runId"])); err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	h.sendAutomationState(requestID, "", "")
}

func (h *Host) handleAutomationRunGet(msg map[string]any) {
	requestID := str(msg["requestId"])
	jobID := str(msg["jobId"])
	runID := str(msg["runId"])
	rec, err := automation.ReadRun(jobID, runID)
	reply := map[string]any{"type": "automation.run", "requestId": requestID, "jobId": jobID, "runId": runID}
	if err != nil {
		reply["error"] = err.Error()
	} else {
		reply["run"] = rec
	}
	h.send(reply)
}

func (h *Host) handleAutomationQuickSave(msg map[string]any) {
	requestID := str(msg["requestId"])
	input, err := decodeAutomationInput[automationQuickInput](msg["item"])
	if err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	saved, err := automation.SaveQuick(automation.QuickCommand{ID: input.ID, Name: input.Name, Content: input.Content, Enabled: input.Enabled})
	if err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	h.sendAutomationState(requestID, saved.ID, "")
}

func (h *Host) handleAutomationQuickDelete(msg map[string]any) {
	requestID := str(msg["requestId"])
	if err := automation.DeleteQuick(str(msg["id"])); err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	h.sendAutomationState(requestID, "", "")
}

func (h *Host) handleAutomationQuickSetEnabled(msg map[string]any) {
	requestID := str(msg["requestId"])
	enabled, _ := msg["enabled"].(bool)
	if err := automation.SetQuickEnabled(str(msg["id"]), enabled); err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	h.sendAutomationState(requestID, "", "")
}

func (h *Host) handleAutomationQuickUsed(msg map[string]any) {
	requestID := str(msg["requestId"])
	if err := automation.MarkQuickUsed(str(msg["name"])); err != nil {
		h.sendAutomationState(requestID, "", err.Error())
		return
	}
	h.sendAutomationState(requestID, "", "")
}

func automationPromptPreamble() string {
	return "[OpenSider automation]\n" +
		"You can manage OpenSider scheduled tasks and quick commands with the host CLI: " +
		"~/.opensider/runtime/opensider automation --help (cron/quick list,get,create,update,delete,enable,disable,run).\n" +
		"If a message contains [快捷指令：<name>] with [指令内容] and [用户输入], treat [指令内容] as the reusable instruction template and the entire [用户输入] block as its arguments; combine them to carry out the user's intent.\n\n"
}

func (h *Host) persistAutomationSelection() {
	h.mu.Lock()
	provider := ""
	if h.currentAgent != nil {
		provider = h.currentAgent.Profile.ID
	}
	model := h.catalog.CurrentID
	h.mu.Unlock()
	if provider != "" {
		if err := automation.SaveLastSelection(provider, model); err != nil {
			log.Log("automation last selection save failed: " + err.Error())
		}
	}
}
