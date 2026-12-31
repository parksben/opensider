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
	"github.com/parksben/opensider/internal/protocol"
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
	for _, profile := range detect.CatalogProfiles() {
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
		if !sessionctl.HostHeartbeatFresh(hostRoot, 10*time.Second) {
			d.writeSessionResult(cmd, sessionctl.Result{OK: false, Error: "OpenSider Host is not running; session management commands (list/get/create/update/delete) need the OpenSider panel open. Run `sessions config <id>` or `sessions switch <id> ...` instead, which work without the panel."})
			return
		}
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

type sessionConfigSnapshot struct {
	ProviderID     string
	ModelID        string
	OptionValues   map[string]string
	ModeID         string
	Policy         string
	AvailableModes []string
	Revision       int64
}

func sameStringSlice(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func cloneStringSlice(values []string) []string {
	if len(values) == 0 {
		return nil
	}
	out := make([]string, 0, len(values))
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			out = append(out, value)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func containsModeID(values []string, modeID string) bool {
	for _, value := range values {
		if strings.EqualFold(strings.TrimSpace(value), modeID) {
			return true
		}
	}
	return false
}

func feishuSessionConfigSnapshot(state *FeishuState, sessionID string) (sessionConfigSnapshot, bool) {
	if state == nil {
		return sessionConfigSnapshot{}, false
	}
	if feishuSessionIsMain(sessionID) {
		return sessionConfigSnapshot{
			ProviderID:     firstNonEmpty(state.MainProviderID, state.MainACPSessionProvider),
			ModelID:        state.MainModelID,
			OptionValues:   cloneStringMap(state.MainOptionValues),
			ModeID:         state.MainModeID,
			Policy:         state.MainPolicy,
			AvailableModes: cloneStringSlice(state.MainAvailableModes),
			Revision:       state.MainConfigRevision,
		}, true
	}
	if binding := BindingBySession(state, sessionID); binding != nil {
		return sessionConfigSnapshot{
			ProviderID:     firstNonEmpty(binding.ProviderID, binding.ACPSessionProvider),
			ModelID:        binding.ModelID,
			OptionValues:   cloneStringMap(binding.OptionValues),
			ModeID:         binding.ModeID,
			Policy:         binding.Policy,
			AvailableModes: cloneStringSlice(binding.AvailableModes),
			Revision:       binding.ConfigRevision,
		}, true
	}
	if panel := state.PanelConfigs[sessionID]; panel != nil {
		return sessionConfigSnapshot{
			ProviderID:     panel.ProviderID,
			ModelID:        panel.ModelID,
			OptionValues:   cloneStringMap(panel.OptionValues),
			ModeID:         panel.ModeID,
			Policy:         panel.Policy,
			AvailableModes: cloneStringSlice(panel.AvailableModes),
			Revision:       panel.ConfigRevision,
		}, true
	}
	return sessionConfigSnapshot{}, false
}

func sessionConfigPayload(sessionID string, snap sessionConfigSnapshot) map[string]any {
	options := map[string]string{}
	for key, value := range snap.OptionValues {
		options[key] = value
	}
	payload := map[string]any{
		"sessionId":    sessionID,
		"providerId":   snap.ProviderID,
		"modelId":      snap.ModelID,
		"optionValues": options,
		"modeId":       snap.ModeID,
		"policy":       snap.Policy,
		"revision":     snap.Revision,
	}
	if len(snap.AvailableModes) > 0 {
		payload["availableModes"] = snap.AvailableModes
	}
	return payload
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
	snap, ok := feishuSessionConfigSnapshot(state, id)
	panelOnly := !feishuSessionIsMain(id) && BindingBySession(state, id) == nil
	if !ok {
		if !panelOnly {
			return sessionctl.Result{OK: false, Error: fmt.Sprintf("session is not linked to Feishu: %s", id)}
		}
		snap = sessionConfigSnapshot{Policy: string(protocol.PolicyAsk)}
	}
	if cmd.Action == "config" {
		data := map[string]any{
			"sessionId":            id,
			"config":               sessionConfigPayload(id, snap),
			"availableAgents":      enabledDaemonAgents(),
			"availablePermissions": protocol.AgentPolicyValues(),
		}
		if len(snap.AvailableModes) > 0 {
			data["availableModes"] = snap.AvailableModes
		}
		return sessionctl.Result{OK: true, Data: data}
	}
	agentID := strings.TrimSpace(str(cmd.Args["agent"]))
	modelID := strings.TrimSpace(str(cmd.Args["model"]))
	effort := strings.TrimSpace(str(cmd.Args["effort"]))
	modeID := strings.TrimSpace(str(cmd.Args["mode"]))
	permissionRaw := strings.TrimSpace(str(cmd.Args["permission"]))
	if agentID == "" && modelID == "" && effort == "" && modeID == "" && permissionRaw == "" {
		return sessionctl.Result{OK: false, Error: "at least one of --agent, --model, --effort, --mode, or --permission is required"}
	}
	permission := ""
	if permissionRaw != "" {
		normalized, valid := protocol.NormalizeAgentPolicy(permissionRaw)
		if !valid {
			return sessionctl.Result{OK: false, Error: fmt.Sprintf("invalid permission %q; expected one of %s", permissionRaw, strings.Join(protocol.AgentPolicyValues(), ", "))}
		}
		permission = string(normalized)
	}
	if agentID != "" {
		if disabledAgentIDs()[agentID] {
			return sessionctl.Result{OK: false, Error: fmt.Sprintf("agent %s is disabled", agentID)}
		}
		if detect.CachedResolved(agentID) == nil && detect.ResolveProfile(agentID) == nil {
			return sessionctl.Result{OK: false, Error: fmt.Sprintf("unknown agent: %s", agentID)}
		}
	}
	newProvider := snap.ProviderID
	newModel := snap.ModelID
	newOptions := cloneStringMap(snap.OptionValues)
	newMode := snap.ModeID
	newPolicy := snap.Policy
	providerChanged := false
	if agentID != "" && agentID != snap.ProviderID {
		newProvider = agentID
		newModel = ""
		newOptions = nil
		newMode = ""
		providerChanged = true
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
	if modeID != "" {
		availableModes := cloneStringSlice(snap.AvailableModes)
		if providerChanged {
			availableModes = nil
		}
		if len(availableModes) > 0 && !containsModeID(availableModes, modeID) {
			return sessionctl.Result{OK: false, Error: fmt.Sprintf("mode %q is not available; available modes: %s", modeID, strings.Join(availableModes, ", "))}
		}
		newMode = modeID
	}
	if permission != "" {
		newPolicy = permission
	}
	if newPolicy == "" {
		newPolicy = string(protocol.PolicyAsk)
	}
	newOptions = cleanSessionOptionValues(newOptions)

	d.groupMu.Lock()
	latest, loadErr := LoadFeishuState()
	if loadErr != nil {
		d.groupMu.Unlock()
		return sessionctl.Result{OK: false, Error: loadErr.Error()}
	}
	changed := false
	newRevision := snap.Revision
	availableModes := cloneStringSlice(snap.AvailableModes)
	if providerChanged {
		availableModes = nil
	}
	if feishuSessionIsMain(id) {
		prev := sessionConfigSnapshot{
			ProviderID: firstNonEmpty(latest.MainProviderID, latest.MainACPSessionProvider),
			ModelID:    latest.MainModelID, OptionValues: latest.MainOptionValues,
			ModeID: latest.MainModeID, Policy: latest.MainPolicy,
			AvailableModes: latest.MainAvailableModes, Revision: latest.MainConfigRevision,
		}
		changed = prev.ProviderID != newProvider || prev.ModelID != newModel || !sameStringMap(prev.OptionValues, newOptions) ||
			prev.ModeID != newMode || prev.Policy != newPolicy
		if changed {
			latest.MainProviderID = newProvider
			latest.MainModelID = newModel
			latest.MainOptionValues = newOptions
			latest.MainModeID = newMode
			latest.MainPolicy = newPolicy
			latest.MainAvailableModes = availableModes
			if newProvider != prev.ProviderID {
				latest.MainACPSessionID = ""
				latest.MainACPSessionProvider = ""
				if events, err := ReadJournal(FeishuMainSessionID); err == nil && BuildJournalContext(events, "") != "" {
					latest.MainNeedsContext = true
				}
			}
			latest.MainConfigRevision++
			newRevision = latest.MainConfigRevision
		}
	} else if binding := BindingBySession(latest, id); binding != nil {
		prev := sessionConfigSnapshot{
			ProviderID: firstNonEmpty(binding.ProviderID, binding.ACPSessionProvider),
			ModelID:    binding.ModelID, OptionValues: binding.OptionValues,
			ModeID: binding.ModeID, Policy: binding.Policy,
			AvailableModes: binding.AvailableModes, Revision: binding.ConfigRevision,
		}
		changed = prev.ProviderID != newProvider || prev.ModelID != newModel || !sameStringMap(prev.OptionValues, newOptions) ||
			prev.ModeID != newMode || prev.Policy != newPolicy
		if changed {
			binding.ProviderID = newProvider
			binding.ModelID = newModel
			binding.OptionValues = newOptions
			binding.ModeID = newMode
			binding.Policy = newPolicy
			binding.AvailableModes = availableModes
			if newProvider != prev.ProviderID {
				binding.ACPSessionID = ""
				binding.ACPSessionProvider = ""
				if events, err := ReadJournal(id); err == nil && BuildJournalContext(events, "") != "" {
					binding.NeedsContext = true
				}
			}
			binding.ConfigRevision++
			binding.UpdatedAt = time.Now().UnixMilli()
			newRevision = binding.ConfigRevision
		}
	} else {
		if latest.PanelConfigs == nil {
			latest.PanelConfigs = map[string]*PanelSessionConfig{}
		}
		panel := latest.PanelConfigs[id]
		if panel == nil {
			panel = &PanelSessionConfig{SessionID: id}
			latest.PanelConfigs[id] = panel
		}
		prev := sessionConfigSnapshot{
			ProviderID: panel.ProviderID, ModelID: panel.ModelID, OptionValues: panel.OptionValues,
			ModeID: panel.ModeID, Policy: panel.Policy, AvailableModes: panel.AvailableModes, Revision: panel.ConfigRevision,
		}
		changed = prev.ProviderID != newProvider || prev.ModelID != newModel || !sameStringMap(prev.OptionValues, newOptions) ||
			prev.ModeID != newMode || prev.Policy != newPolicy
		if changed {
			panel.ProviderID = newProvider
			panel.ModelID = newModel
			panel.OptionValues = newOptions
			panel.ModeID = newMode
			panel.Policy = newPolicy
			panel.AvailableModes = availableModes
			panel.ConfigRevision++
			panel.UpdatedAt = time.Now().UnixMilli()
			newRevision = panel.ConfigRevision
		}
	}
	if changed {
		if err := SaveFeishuState(latest); err != nil {
			d.groupMu.Unlock()
			return sessionctl.Result{OK: false, Error: err.Error()}
		}
	}
	d.groupMu.Unlock()
	if changed {
		payload := sessionConfigPayload(id, sessionConfigSnapshot{
			ProviderID: newProvider, ModelID: newModel, OptionValues: newOptions,
			ModeID: newMode, Policy: newPolicy, AvailableModes: availableModes, Revision: newRevision,
		})
		d.broadcastEvent("feishu.sessionConfig", payload)
		d.applyQueuedSessionConfig(id, newProvider, newModel, newOptions, newMode, newPolicy, availableModes)
	}
	updated := sessionConfigSnapshot{
		ProviderID: newProvider, ModelID: newModel, OptionValues: newOptions,
		ModeID: newMode, Policy: newPolicy, AvailableModes: availableModes, Revision: newRevision,
	}
	data := map[string]any{
		"sessionId":            id,
		"config":               sessionConfigPayload(id, updated),
		"availablePermissions": protocol.AgentPolicyValues(),
		"appliedNow":           false,
		"effective":            "next_turn",
		"note":                 "Changes are persisted and take effect on the next turn; the current turn is not affected.",
	}
	if len(availableModes) > 0 {
		data["availableModes"] = availableModes
	}
	return sessionctl.Result{OK: true, Data: data}
}

func (d *Daemon) applyQueuedSessionConfig(sessionID, providerID, modelID string, optionValues map[string]string, modeID, policy string, availableModes []string) {
	key := d.resolveConversationKey(sessionID)
	q := d.queueFor(key)
	q.mu.Lock()
	defer q.mu.Unlock()
	for _, task := range q.items {
		if task == nil || task.SessionID != sessionID {
			continue
		}
		task.ProviderID = providerID
		task.ModelID = modelID
		task.OptionValues = cloneStringMap(optionValues)
		task.ModeID = modeID
		if task.PanelOrigin {
			task.Policy = ""
		} else {
			task.Policy = policy
		}
		if len(availableModes) > 0 {
			task.AvailableModes = cloneStringSlice(availableModes)
		}
	}
}

func (d *Daemon) applyQueuedSessionExecution(sessionID, modeID, policy string) {
	key := d.resolveConversationKey(sessionID)
	q := d.queueFor(key)
	q.mu.Lock()
	defer q.mu.Unlock()
	for _, task := range q.items {
		if task == nil || task.SessionID != sessionID {
			continue
		}
		task.ModeID = modeID
		if task.PanelOrigin {
			task.Policy = ""
		} else {
			task.Policy = policy
		}
	}
}

func (d *Daemon) syncSessionConfigFromPanel(sessionID, providerID, modelID string, optionValues map[string]string, modeID, policy string, availableModes []string, revision int64) (map[string]any, error) {
	id := strings.TrimSpace(sessionID)
	if id == "" {
		return nil, errors.New("session id is required")
	}
	providedProvider := strings.TrimSpace(providerID)
	providedModel := strings.TrimSpace(modelID)
	providedMode := strings.TrimSpace(modeID)
	providedPolicy := strings.TrimSpace(policy)
	if providedPolicy != "" {
		normalized, valid := protocol.NormalizeAgentPolicy(providedPolicy)
		if !valid {
			return nil, fmt.Errorf("invalid permission %q", providedPolicy)
		}
		providedPolicy = string(normalized)
	}
	providedModes := cloneStringSlice(availableModes)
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
		if providedProvider != "" && providedProvider != state.MainProviderID {
			state.MainProviderID = providedProvider
			state.MainACPSessionID = ""
			state.MainACPSessionProvider = ""
			if events, err := ReadJournal(FeishuMainSessionID); err == nil && BuildJournalContext(events, "") != "" {
				state.MainNeedsContext = true
			}
			if providedModel == "" {
				state.MainModelID = ""
				state.MainOptionValues = nil
			}
			state.MainModeID = ""
			state.MainAvailableModes = nil
			changed = true
		}
		if providedModel != "" && providedModel != state.MainModelID {
			state.MainModelID = providedModel
			changed = true
		}
		if optionValues != nil && !sameStringMap(state.MainOptionValues, options) {
			state.MainOptionValues = options
			changed = true
		}
		if providedMode != "" && providedMode != state.MainModeID {
			state.MainModeID = providedMode
			changed = true
		}
		if providedPolicy != "" && providedPolicy != state.MainPolicy {
			state.MainPolicy = providedPolicy
			changed = true
		}
		if len(providedModes) > 0 && !sameStringSlice(state.MainAvailableModes, providedModes) {
			state.MainAvailableModes = providedModes
			changed = true
		}
		if changed {
			state.MainConfigRevision++
			eventRevision = state.MainConfigRevision
		}
	} else if binding := BindingBySession(state, id); binding != nil {
		origin := strings.ToLower(strings.TrimSpace(binding.Origin))
		if origin != "session" && origin != "bridge" {
			return map[string]any{"skipped": true}, nil
		}
		if revision > 0 && revision < binding.ConfigRevision {
			return map[string]any{"skipped": true, "revision": binding.ConfigRevision}, nil
		}
		if providedProvider != "" && providedProvider != binding.ProviderID {
			binding.ProviderID = providedProvider
			binding.ACPSessionID = ""
			binding.ACPSessionProvider = ""
			if events, err := ReadJournal(id); err == nil && BuildJournalContext(events, "") != "" {
				binding.NeedsContext = true
			}
			if providedModel == "" {
				binding.ModelID = ""
				binding.OptionValues = nil
			}
			binding.ModeID = ""
			binding.AvailableModes = nil
			changed = true
		}
		if providedModel != "" && providedModel != binding.ModelID {
			binding.ModelID = providedModel
			changed = true
		}
		if optionValues != nil && !sameStringMap(binding.OptionValues, options) {
			binding.OptionValues = options
			changed = true
		}
		if providedMode != "" && providedMode != binding.ModeID {
			binding.ModeID = providedMode
			changed = true
		}
		if providedPolicy != "" && providedPolicy != binding.Policy {
			binding.Policy = providedPolicy
			changed = true
		}
		if len(providedModes) > 0 && !sameStringSlice(binding.AvailableModes, providedModes) {
			binding.AvailableModes = providedModes
			changed = true
		}
		if changed {
			binding.ConfigRevision++
			binding.UpdatedAt = time.Now().UnixMilli()
			eventRevision = binding.ConfigRevision
		}
	} else {
		if state.PanelConfigs == nil {
			state.PanelConfigs = map[string]*PanelSessionConfig{}
		}
		panel := state.PanelConfigs[id]
		if panel == nil {
			panel = &PanelSessionConfig{SessionID: id}
			state.PanelConfigs[id] = panel
		}
		if providedProvider != "" && providedProvider != panel.ProviderID {
			if panel.ProviderID != "" {
				panel.ModelID = ""
				panel.OptionValues = nil
			}
			panel.ProviderID = providedProvider
			panel.ModeID = ""
			panel.AvailableModes = nil
			changed = true
		}
		if providedModel != "" && providedModel != panel.ModelID {
			panel.ModelID = providedModel
			changed = true
		}
		if optionValues != nil && !sameStringMap(panel.OptionValues, options) {
			panel.OptionValues = options
			changed = true
		}
		if providedMode != "" && providedMode != panel.ModeID {
			panel.ModeID = providedMode
			changed = true
		}
		if providedPolicy != "" && providedPolicy != panel.Policy {
			panel.Policy = providedPolicy
			changed = true
		}
		if len(providedModes) > 0 && !sameStringSlice(panel.AvailableModes, providedModes) {
			panel.AvailableModes = providedModes
			changed = true
		}
		if changed {
			panel.ConfigRevision++
			panel.UpdatedAt = time.Now().UnixMilli()
			eventRevision = panel.ConfigRevision
		}
	}
	if !changed {
		return map[string]any{"skipped": true}, nil
	}
	if err := SaveFeishuState(state); err != nil {
		return nil, err
	}
	snap, _ := feishuSessionConfigSnapshot(state, id)
	snap.OptionValues = options
	payload := sessionConfigPayload(id, snap)
	payload["revision"] = eventRevision
	d.broadcastEvent("feishu.sessionConfig", payload)
	d.applyQueuedSessionConfig(id, snap.ProviderID, snap.ModelID, snap.OptionValues, snap.ModeID, snap.Policy, snap.AvailableModes)
	return map[string]any{"saved": true, "revision": eventRevision}, nil
}
