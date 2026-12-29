package connectors

import (
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/sessionctl"
)

func connectorSessionControlDir() string {
	return filepath.Join(paths.ConnectorsDir(), "session-control")
}

func feishuSessionIsMain(sessionID string) bool {
	id := strings.TrimSpace(sessionID)
	return id == FeishuMainSessionID || id == "feishu-main"
}

func cleanSessionOptionValues(values map[string]string) map[string]string {
	if len(values) == 0 {
		return nil
	}
	out := map[string]string{}
	for k, v := range values {
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		if k != "" && v != "" {
			out[k] = v
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func cloneStringMap(values map[string]string) map[string]string {
	if len(values) == 0 {
		return nil
	}
	out := make(map[string]string, len(values))
	for k, v := range values {
		out[k] = v
	}
	return out
}

func enabledDaemonAgents() []string {
	disabled := disabledAgentIDs()
	var out []string
	for _, profile := range detect.Profiles() {
		id := strings.TrimSpace(profile.ID)
		if id == "" || disabled[id] {
			continue
		}
		if detect.CachedResolved(id) != nil || detect.ResolveProfile(id) != nil {
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out
}

func (d *Daemon) writeSessionResult(cmd sessionctl.Command, res sessionctl.Result) {
	res.ID = cmd.ID
	root := strings.TrimSpace(cmd.Root)
	if root == "" {
		root = d.sessionControlRoot
	}
	if root == "" {
		root = connectorSessionControlDir()
	}
	if err := sessionctl.WriteResultAt(root, res); err != nil {
		log.Log("connectors: write session command result failed: " + err.Error())
	}
}

func (d *Daemon) handleSessionControlCommand(cmd sessionctl.Command) {
	if cmd.Action != "config" && cmd.Action != "switch" {
		hostRoot := paths.SidebarHome()
		forward := cmd
		forward.Root = hostRoot
		if err := sessionctl.WriteCommandAt(hostRoot, forward); err != nil {
			d.writeSessionResult(cmd, sessionctl.Result{OK: false, Error: "forward session command failed: " + err.Error()})
			return
		}
		res, err := sessionctl.WaitResultAt(hostRoot, cmd.ID, 110*time.Second)
		if err != nil {
			res = sessionctl.Result{OK: false, Error: "timed out waiting for OpenSider Host to handle the session command"}
		}
		d.writeSessionResult(cmd, res)
		return
	}
	d.writeSessionResult(cmd, d.handleFeishuSessionConfigCommand(cmd))
}

func feishuSessionConfigSnapshot(state *FeishuState, sessionID string) (provider, model string, options map[string]string, revision int64, ok bool) {
	if state == nil {
		return "", "", nil, 0, false
	}
	if feishuSessionIsMain(sessionID) {
		provider = firstNonEmpty(state.MainProviderID, state.MainACPSessionProvider)
		return provider, state.MainModelID, cloneStringMap(state.MainOptionValues), state.MainConfigRevision, true
	}
	binding := BindingBySession(state, sessionID)
	if binding == nil {
		return "", "", nil, 0, false
	}
	provider = firstNonEmpty(binding.ProviderID, binding.ACPSessionProvider)
	return provider, binding.ModelID, cloneStringMap(binding.OptionValues), binding.ConfigRevision, true
}

func (d *Daemon) handleFeishuSessionConfigCommand(cmd sessionctl.Command) sessionctl.Result {
	id := strings.TrimSpace(str(cmd.Args["id"]))
	if id == "" {
		return sessionctl.Result{OK: false, Error: "session id is required"}
	}
	state, err := LoadFeishuState()
	if err != nil {
		return sessionctl.Result{OK: false, Error: err.Error()}
	}
	provider, model, options, revision, ok := feishuSessionConfigSnapshot(state, id)
	if !ok {
		return sessionctl.Result{OK: false, Error: fmt.Sprintf("session is not linked to Feishu: %s", id)}
	}
	if cmd.Action == "config" {
		return sessionctl.Result{OK: true, Data: map[string]any{
			"sessionId": id,
			"config": map[string]any{
				"sessionId":    id,
				"providerId":   provider,
				"modelId":      model,
				"optionValues": options,
				"revision":     revision,
			},
			"availableAgents": enabledDaemonAgents(),
		}}
	}
	agentID := strings.TrimSpace(str(cmd.Args["agent"]))
	modelID := strings.TrimSpace(str(cmd.Args["model"]))
	effort := strings.TrimSpace(str(cmd.Args["effort"]))
	if agentID == "" && modelID == "" && effort == "" {
		return sessionctl.Result{OK: false, Error: "at least one of --agent, --model, or --effort is required"}
	}
	if agentID != "" {
		if disabledAgentIDs()[agentID] {
			return sessionctl.Result{OK: false, Error: fmt.Sprintf("agent %s is disabled", agentID)}
		}
		if detect.CachedResolved(agentID) == nil && detect.ResolveProfile(agentID) == nil {
			return sessionctl.Result{OK: false, Error: fmt.Sprintf("unknown agent: %s", agentID)}
		}
	}
	newProvider := provider
	newModel := model
	newOptions := cloneStringMap(options)
	if agentID != "" && agentID != provider {
		newProvider = agentID
		newModel = ""
		newOptions = nil
	} else if agentID != "" {
		newProvider = agentID
	}
	if modelID != "" {
		if modelID != newModel {
			newOptions = nil
		}
		newModel = modelID
	}
	if effort != "" {
		configID := ""
		for key := range newOptions {
			lower := strings.ToLower(key)
			if strings.Contains(lower, "thought") || strings.Contains(lower, "effort") || strings.Contains(lower, "reason") {
				configID = key
				break
			}
		}
		if configID == "" {
			configID = "thought_level"
		}
		if newOptions == nil {
			newOptions = map[string]string{}
		}
		newOptions[configID] = effort
	}
	newOptions = cleanSessionOptionValues(newOptions)

	d.groupMu.Lock()
	latest, loadErr := LoadFeishuState()
	if loadErr != nil {
		d.groupMu.Unlock()
		return sessionctl.Result{OK: false, Error: loadErr.Error()}
	}
	payload := map[string]any{
		"sessionId":    id,
		"providerId":   newProvider,
		"modelId":      newModel,
		"optionValues": newOptions,
	}
	if feishuSessionIsMain(id) {
		prevProvider := firstNonEmpty(latest.MainProviderID, latest.MainACPSessionProvider)
		latest.MainProviderID = newProvider
		latest.MainModelID = newModel
		latest.MainOptionValues = newOptions
		if newProvider != "" && newProvider != prevProvider {
			latest.MainACPSessionID = ""
			latest.MainACPSessionProvider = ""
			if events, err := ReadJournal(FeishuMainSessionID); err == nil && BuildJournalContext(events, "") != "" {
				latest.MainNeedsContext = true
			}
		}
		latest.MainConfigRevision++
		payload["revision"] = latest.MainConfigRevision
	} else {
		binding := BindingBySession(latest, id)
		if binding == nil {
			d.groupMu.Unlock()
			return sessionctl.Result{OK: false, Error: fmt.Sprintf("session is not linked to Feishu: %s", id)}
		}
		prevProvider := firstNonEmpty(binding.ProviderID, binding.ACPSessionProvider)
		binding.ProviderID = newProvider
		binding.ModelID = newModel
		binding.OptionValues = newOptions
		if newProvider != "" && newProvider != prevProvider {
			binding.ACPSessionID = ""
			binding.ACPSessionProvider = ""
			if events, err := ReadJournal(id); err == nil && BuildJournalContext(events, "") != "" {
				binding.NeedsContext = true
			}
		}
		binding.ConfigRevision++
		binding.UpdatedAt = time.Now().UnixMilli()
		payload["revision"] = binding.ConfigRevision
	}
	if err := SaveFeishuState(latest); err != nil {
		d.groupMu.Unlock()
		return sessionctl.Result{OK: false, Error: err.Error()}
	}
	d.groupMu.Unlock()
	d.broadcastEvent("feishu.sessionConfig", payload)
	return sessionctl.Result{OK: true, Data: map[string]any{
		"sessionId": id,
		"config": map[string]any{
			"sessionId":    id,
			"providerId":   newProvider,
			"modelId":      newModel,
			"optionValues": newOptions,
			"revision":     payload["revision"],
		},
		"appliedNow": false,
		"effective":  "next_turn",
		"note":       "Changes are persisted and take effect on the next turn; the current turn is not affected.",
	}}
}

func (d *Daemon) syncSessionConfigFromPanel(sessionID, providerID, modelID string, optionValues map[string]string, revision int64) (map[string]any, error) {
	id := strings.TrimSpace(sessionID)
	if id == "" {
		return nil, errors.New("session id is required")
	}
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return nil, err
	}
	options := cleanSessionOptionValues(optionValues)
	changed := false
	var eventRevision int64
	if feishuSessionIsMain(id) {
		if revision > 0 && revision < state.MainConfigRevision {
			return map[string]any{"skipped": true, "revision": state.MainConfigRevision}, nil
		}
		provider := strings.TrimSpace(providerID)
		model := strings.TrimSpace(modelID)
		if provider != "" && provider != state.MainProviderID {
			state.MainProviderID = provider
			state.MainACPSessionID = ""
			state.MainACPSessionProvider = ""
			if events, err := ReadJournal(FeishuMainSessionID); err == nil && BuildJournalContext(events, "") != "" {
				state.MainNeedsContext = true
			}
			if model == "" {
				state.MainModelID = ""
				state.MainOptionValues = nil
			}
			changed = true
		}
		if model != "" && model != state.MainModelID {
			state.MainModelID = model
			changed = true
		}
		if optionValues != nil && !sameStringMap(state.MainOptionValues, options) {
			state.MainOptionValues = options
			changed = true
		}
		if changed {
			state.MainConfigRevision++
			eventRevision = state.MainConfigRevision
		}
	} else {
		binding := BindingBySession(state, id)
		if binding == nil {
			return map[string]any{"skipped": true}, nil
		}
		origin := strings.ToLower(strings.TrimSpace(binding.Origin))
		if origin != "session" && origin != "bridge" {
			return map[string]any{"skipped": true}, nil
		}
		if revision > 0 && revision < binding.ConfigRevision {
			return map[string]any{"skipped": true, "revision": binding.ConfigRevision}, nil
		}
		provider := strings.TrimSpace(providerID)
		model := strings.TrimSpace(modelID)
		if provider != "" && provider != binding.ProviderID {
			binding.ProviderID = provider
			binding.ACPSessionID = ""
			binding.ACPSessionProvider = ""
			if events, err := ReadJournal(id); err == nil && BuildJournalContext(events, "") != "" {
				binding.NeedsContext = true
			}
			if model == "" {
				binding.ModelID = ""
				binding.OptionValues = nil
			}
			changed = true
		}
		if model != "" && model != binding.ModelID {
			binding.ModelID = model
			changed = true
		}
		if optionValues != nil && !sameStringMap(binding.OptionValues, options) {
			binding.OptionValues = options
			changed = true
		}
		if changed {
			binding.ConfigRevision++
			binding.UpdatedAt = time.Now().UnixMilli()
			eventRevision = binding.ConfigRevision
		}
	}
	if !changed {
		return map[string]any{"skipped": true}, nil
	}
	if err := SaveFeishuState(state); err != nil {
		return nil, err
	}
	d.broadcastEvent("feishu.sessionConfig", map[string]any{
		"sessionId":    id,
		"providerId":   strings.TrimSpace(providerID),
		"modelId":      strings.TrimSpace(modelID),
		"optionValues": options,
		"revision":     eventRevision,
	})
	return map[string]any{"saved": true, "revision": eventRevision}, nil
}
