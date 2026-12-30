package host

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/connectors"
	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/models"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/protocol"
	"github.com/parksben/opensider/internal/sessioncfg"
	"github.com/parksben/opensider/internal/sessionctl"
)

// sessionConfigEntry is the Host-authoritative desired configuration for one local
// OpenSider session. The panel updates it immediately on UI changes, and the Agent can
// update it through `sessions switch`; the running turn keeps its bound runtime, and
// these values are applied before the next prompt.
type sessionConfigEntry struct {
	SessionID      string            `json:"sessionId"`
	ProviderID     string            `json:"providerId,omitempty"`
	ModelID        string            `json:"modelId,omitempty"`
	OptionValues   map[string]string `json:"optionValues,omitempty"`
	ModeID         string            `json:"modeId,omitempty"`
	Policy         string            `json:"policy,omitempty"`
	AvailableModes []string          `json:"availableModes,omitempty"`
	ACPID          string            `json:"acpSessionId,omitempty"`
	Revision       int64             `json:"revision,omitempty"`
	UpdatedAt      int64             `json:"updatedAt,omitempty"`
}

type sessionConfigStore struct {
	mu      sync.Mutex
	loaded  bool
	entries map[string]*sessionConfigEntry
}

func sessionConfigsPath() string {
	return filepath.Join(paths.SidebarHome(), "session-configs.json")
}

func (h *Host) loadSessionConfigsLocked() {
	if h.sessionConfigStore == nil {
		h.sessionConfigStore = &sessionConfigStore{}
	}
	s := h.sessionConfigStore
	if s.loaded {
		return
	}
	s.loaded = true
	s.entries = map[string]*sessionConfigEntry{}
	raw, err := os.ReadFile(sessionConfigsPath())
	if err != nil || len(raw) == 0 {
		return
	}
	var entries map[string]*sessionConfigEntry
	if err := json.Unmarshal(raw, &entries); err != nil {
		log.Log("session configs load failed: " + err.Error())
		return
	}
	for id, entry := range entries {
		if entry == nil || strings.TrimSpace(id) == "" {
			continue
		}
		entry.SessionID = id
		s.entries[id] = entry
	}
}

func (h *Host) persistSessionConfigsLocked() {
	s := h.sessionConfigStore
	if s == nil {
		return
	}
	if err := os.MkdirAll(filepath.Dir(sessionConfigsPath()), 0o700); err != nil {
		log.Log("session configs dir failed: " + err.Error())
		return
	}
	raw, err := json.MarshalIndent(s.entries, "", "  ")
	if err != nil {
		log.Log("session configs encode failed: " + err.Error())
		return
	}
	tmp := sessionConfigsPath() + ".tmp"
	if err := os.WriteFile(tmp, append(raw, '\n'), 0o600); err != nil {
		log.Log("session configs write failed: " + err.Error())
		return
	}
	if err := os.Rename(tmp, sessionConfigsPath()); err != nil {
		log.Log("session configs rename failed: " + err.Error())
	}
}

func (h *Host) sessionConfigEntry(localSessionID string) *sessionConfigEntry {
	id := strings.TrimSpace(localSessionID)
	if id == "" {
		return nil
	}
	h.mu.Lock()
	s := h.sessionConfigStore
	h.mu.Unlock()
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	h.loadSessionConfigsLocked()
	entry := s.entries[id]
	if entry == nil {
		return nil
	}
	cp := *entry
	if len(entry.OptionValues) > 0 {
		cp.OptionValues = make(map[string]string, len(entry.OptionValues))
		for k, v := range entry.OptionValues {
			cp.OptionValues[k] = v
		}
	}
	if len(entry.AvailableModes) > 0 {
		cp.AvailableModes = append([]string(nil), entry.AvailableModes...)
	}
	return &cp
}

func (h *Host) mutateSessionConfig(localSessionID string, mutate func(*sessionConfigEntry) bool) (*sessionConfigEntry, bool) {
	id := strings.TrimSpace(localSessionID)
	if id == "" {
		return nil, false
	}
	h.mu.Lock()
	if h.sessionConfigStore == nil {
		h.sessionConfigStore = &sessionConfigStore{}
	}
	s := h.sessionConfigStore
	h.mu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	h.loadSessionConfigsLocked()
	entry := s.entries[id]
	if entry == nil {
		entry = &sessionConfigEntry{SessionID: id}
		s.entries[id] = entry
	}
	changed := mutate(entry)
	if changed {
		entry.Revision++
		entry.UpdatedAt = time.Now().UnixMilli()
		h.persistSessionConfigsLocked()
	}
	cp := *entry
	if len(entry.OptionValues) > 0 {
		cp.OptionValues = make(map[string]string, len(entry.OptionValues))
		for k, v := range entry.OptionValues {
			cp.OptionValues[k] = v
		}
	}
	if len(entry.AvailableModes) > 0 {
		cp.AvailableModes = append([]string(nil), entry.AvailableModes...)
	}
	return &cp, changed
}

func cleanOptionValuesMap(raw map[string]string) map[string]string {
	if len(raw) == 0 {
		return nil
	}
	out := map[string]string{}
	for k, v := range raw {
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

func sameOptionsMap(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for k, v := range a {
		if b[k] != v {
			return false
		}
	}
	return true
}

func (h *Host) sendSessionConfig(entry *sessionConfigEntry) {
	if entry == nil {
		return
	}
	h.send(map[string]any{
		"type":           "session.config",
		"sessionId":      entry.SessionID,
		"providerId":     entry.ProviderID,
		"modelId":        entry.ModelID,
		"optionValues":   entry.OptionValues,
		"modeId":         entry.ModeID,
		"policy":         entry.Policy,
		"availableModes": entry.AvailableModes,
		"revision":       entry.Revision,
		"pending":        true,
	})
}

func (h *Host) updateDesiredFromMsg(msg map[string]any) *sessionConfigEntry {
	localID := strings.TrimSpace(str(msg["localSessionId"]))
	if localID == "" {
		return nil
	}
	providerID := providerIDFromMsg(msg)
	modelID := str(msg["modelId"])
	configID := str(msg["configId"])
	optionValue := str(msg["value"])
	modeID := str(msg["modeId"])
	policyRaw := strings.TrimSpace(str(msg["policy"]))
	policy := ""
	if policyRaw != "" {
		if normalized, ok := protocol.NormalizeAgentPolicy(policyRaw); ok {
			policy = string(normalized)
		}
	}
	acpID := ""
	switch str(msg["type"]) {
	case "session.new", "session.use", "session.fork", "prompt":
		acpID = str(msg["sessionId"])
	}
	rawOptions, hasOptions := msg["optionValues"]
	availableModes := stringSliceFromAny(msg["availableModes"])
	entry, changed := h.mutateSessionConfig(localID, func(entry *sessionConfigEntry) bool {
		changed := false
		providerChanged := providerID != "" && entry.ProviderID != providerID
		if providerChanged {
			entry.ProviderID = providerID
			// Desired values from the previous Agent must never leak into the new one.
			entry.ModelID = ""
			entry.ModeID = ""
			entry.AvailableModes = nil
			entry.OptionValues = nil
			entry.ACPID = ""
			changed = true
		}
		if len(availableModes) > 0 && !sameStringSlice(entry.AvailableModes, availableModes) {
			entry.AvailableModes = availableModes
			changed = true
		}
		if modelID != "" {
			nextModel := ""
			if !models.IsUnsetModel(modelID) {
				nextModel = modelID
			}
			if entry.ModelID != nextModel {
				entry.ModelID = nextModel
				changed = true
			}
		}
		if modeID != "" && entry.ModeID != modeID {
			entry.ModeID = modeID
			changed = true
		}
		if policy != "" && entry.Policy != policy {
			entry.Policy = policy
			changed = true
		}
		if configID != "" && optionValue != "" {
			if entry.OptionValues == nil {
				entry.OptionValues = map[string]string{}
			}
			if entry.OptionValues[configID] != optionValue {
				entry.OptionValues[configID] = optionValue
				changed = true
			}
		}
		if hasOptions {
			cleared := cleanOptionValuesMap(optionValuesFromAny(rawOptions))
			if !sameOptionsMap(entry.OptionValues, cleared) {
				entry.OptionValues = cleared
				changed = true
			}
		}
		if acpID != "" && entry.ACPID != acpID {
			entry.ACPID = acpID
			changed = true
		}
		return changed
	})
	if changed {
		h.sendSessionConfig(entry)
		if localID != "feishu-main" {
			h.syncFeishuSessionConfig(entry)
		}
	}
	return entry
}

// applyDesiredConfigToPrepared makes the Host-side metadata session follow the selected
// conversation's model. Engines like OpenCode advertise reasoning effort per model; without
// switching this prepared session the composer loses the effort control until the user
// re-picks a model.
func (h *Host) applyDesiredConfigToPrepared(entry *sessionConfigEntry) {
	if entry == nil || strings.TrimSpace(entry.ProviderID) == "" || models.IsUnsetModel(entry.ModelID) {
		return
	}
	providerID := strings.TrimSpace(entry.ProviderID)
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	if p == nil || p.agentModelID == entry.ModelID {
		h.mu.Unlock()
		return
	}
	p.pendingModelID = entry.ModelID
	p.catalog.CurrentID = entry.ModelID
	if h.activeProvider == providerID {
		h.pendingModelID = entry.ModelID
		h.catalog.CurrentID = entry.ModelID
	}
	h.mu.Unlock()
	h.applyVirtualModel(entry.ModelID, providerID)
	h.sendModelsFor(providerID)
}

func (h *Host) syncFeishuSessionConfig(entry *sessionConfigEntry) {
	if entry == nil || entry.SessionID == "" {
		return
	}
	store := h.ensureConnectorStore()
	c, err := store.Get(connectors.IDFeishu)
	if err != nil || c == nil || !c.Enabled || !store.IsConfigured(*c) {
		return
	}
	payload := map[string]any{
		"sessionId":      entry.SessionID,
		"providerId":     entry.ProviderID,
		"modelId":        entry.ModelID,
		"optionValues":   entry.OptionValues,
		"modeId":         entry.ModeID,
		"policy":         entry.Policy,
		"availableModes": entry.AvailableModes,
		"revision":       entry.Revision,
	}
	go func() {
		if _, err := h.connectorDaemonCall("feishu.sessionConfig", payload, 8*time.Second); err != nil {
			log.Log("connectors: sync session config failed: " + err.Error())
		}
	}()
}

// applySessionDesiredToRuntime applies a session's desired model/options/mode before a
// turn starts. The caller must guarantee the runtime is not currently prompting.
func (h *Host) applySessionDesiredToRuntime(runtime *acpRuntime, entry *sessionConfigEntry) {
	if runtime == nil || runtime.client == nil || entry == nil || h.isPrompting(runtime) {
		return
	}
	providerID := runtimeProviderID(runtime, h.activeProvider)
	if entry.ProviderID != "" && providerID != "" && entry.ProviderID != providerID {
		return
	}
	if entry.ModelID != "" && !models.IsUnsetModel(entry.ModelID) {
		if err := h.applyModel(runtime, entry.ModelID); err != nil {
			log.Log("session desired model skipped: " + err.Error())
		}
	}
	if len(entry.OptionValues) > 0 {
		ids := make([]string, 0, len(entry.OptionValues))
		for id := range entry.OptionValues {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		for _, configID := range ids {
			value := entry.OptionValues[configID]
			if configID == "" || value == "" {
				continue
			}
			if err := runtime.client.SetConfigOption(configID, value); err != nil {
				log.Log("session desired option " + configID + " skipped: " + err.Error())
			}
		}
	}
	if entry.ModeID != "" {
		runtime.client.SetPinnedMode(entry.ModeID)
		if err := runtime.client.SetSessionMode(entry.ModeID); err != nil {
			log.Log("session desired mode " + entry.ModeID + " skipped: " + err.Error())
		}
	}
	if normalized, ok := protocol.NormalizeAgentPolicy(entry.Policy); ok {
		runtime.client.SetPolicy(normalized)
	}
	h.refreshAgentOptions(runtime)
	h.refreshAgentModes(runtime)
}

func (h *Host) recordSessionACP(localSessionID, acpID string) {
	if strings.TrimSpace(localSessionID) == "" || strings.TrimSpace(acpID) == "" {
		return
	}
	entry, changed := h.mutateSessionConfig(localSessionID, func(entry *sessionConfigEntry) bool {
		if entry.ACPID == acpID {
			return false
		}
		entry.ACPID = acpID
		return true
	})
	if changed {
		h.sendSessionConfig(entry)
	}
}

func (h *Host) fallbackSessionConfigFromUIState(sessionID string) *sessionConfigEntry {
	raw, err := os.ReadFile(paths.UIStatePath())
	if err != nil || len(raw) == 0 {
		return nil
	}
	var state struct {
		SelectedProviderID      string                                  `json:"selectedProviderId"`
		SelectedModelByProvider map[string]string                       `json:"selectedModelByProvider"`
		AgentModeByProvider     map[string]string                       `json:"agentModeByProvider"`
		AgentOptionByModel      map[string]map[string]map[string]string `json:"agentOptionByModel"`
		Sessions                []map[string]any                        `json:"sessions"`
	}
	if json.Unmarshal(raw, &state) != nil {
		return nil
	}
	for _, session := range state.Sessions {
		if str(session["id"]) != sessionID {
			continue
		}
		entry := &sessionConfigEntry{SessionID: sessionID}
		entry.ProviderID = strings.TrimSpace(str(session["providerId"]))
		if entry.ProviderID == "" {
			entry.ProviderID = strings.TrimSpace(state.SelectedProviderID)
		}
		if rawModels, ok := session["modelByProvider"].(map[string]any); ok {
			entry.ModelID = strings.TrimSpace(str(rawModels[entry.ProviderID]))
		}
		if entry.ModelID == "" {
			entry.ModelID = strings.TrimSpace(state.SelectedModelByProvider[entry.ProviderID])
		}
		if rawOpts, ok := session["agentOptionByModel"].(map[string]any); ok {
			if byProvider, ok := rawOpts[entry.ProviderID].(map[string]any); ok {
				if byModel, ok := byProvider[entry.ModelID].(map[string]any); ok {
					values := map[string]string{}
					for k, v := range byModel {
						if s := strings.TrimSpace(str(v)); k != "" && s != "" {
							values[k] = s
						}
					}
					entry.OptionValues = cleanOptionValuesMap(values)
				}
			}
		}
		if entry.OptionValues == nil {
			if byModel := state.AgentOptionByModel[entry.ProviderID]; byModel != nil {
				if values := byModel[entry.ModelID]; len(values) > 0 {
					entry.OptionValues = cleanOptionValuesMap(values)
				}
			}
		}
		entry.ModeID = strings.TrimSpace(state.AgentModeByProvider[entry.ProviderID])
		if rawACP, ok := session["acpSessionId"].(string); ok {
			entry.ACPID = strings.TrimSpace(rawACP)
		}
		if entry.ProviderID != "" || entry.ModelID != "" || len(entry.OptionValues) > 0 || entry.ModeID != "" {
			return entry
		}
	}
	return nil
}

func sessionConfigPayload(entry *sessionConfigEntry) map[string]any {
	if entry == nil {
		return nil
	}
	options := map[string]string{}
	for k, v := range entry.OptionValues {
		options[k] = v
	}
	return map[string]any{
		"sessionId":      entry.SessionID,
		"providerId":     entry.ProviderID,
		"modelId":        entry.ModelID,
		"optionValues":   options,
		"modeId":         entry.ModeID,
		"policy":         entry.Policy,
		"availableModes": entry.AvailableModes,
		"acpSessionId":   entry.ACPID,
		"revision":       entry.Revision,
	}
}

func (h *Host) handleSessionConfigCommand(cmd sessionctl.Command) sessionctl.Result {
	id := strings.TrimSpace(str(cmd.Args["id"]))
	if id == "" {
		return sessionctl.Result{ID: cmd.ID, OK: false, Error: "session id is required"}
	}
	entry := h.sessionConfigEntry(id)
	if entry == nil {
		entry = h.fallbackSessionConfigFromUIState(id)
	}
	if cmd.Action == "config" {
		data := map[string]any{"sessionId": id, "config": sessionConfigPayload(entry), "availablePermissions": protocol.AgentPolicyValues()}
		h.mu.Lock()
		agents := make([]string, 0, len(h.lastAgents))
		for _, info := range enabledAgentInfos(decorateAgentInfos(h.lastAgents)) {
			agents = append(agents, info.ID)
		}
		h.mu.Unlock()
		data["availableAgents"] = agents
		if entry != nil && entry.ProviderID != "" {
			h.mu.Lock()
			p := h.stateForLocked(entry.ProviderID)
			var modelsList []string
			var modesList []string
			if p != nil {
				for _, m := range p.catalog.Models {
					if m.ID != "" {
						modelsList = append(modelsList, m.ID)
					}
				}
				for _, option := range p.agentModes.Options {
					if option.ID != "" {
						modesList = append(modesList, option.ID)
					}
				}
			}
			h.mu.Unlock()
			data["availableModels"] = modelsList
			if len(modesList) > 0 {
				data["availableModes"] = modesList
				if cfg, ok := data["config"].(map[string]any); ok {
					cfg["availableModes"] = modesList
				}
			}
		}
		return sessionctl.Result{ID: cmd.ID, OK: true, Data: data}
	}
	if cmd.Action != "switch" {
		return sessionctl.Result{ID: cmd.ID, OK: false, Error: "unsupported session config action"}
	}
	agentID := strings.TrimSpace(str(cmd.Args["agent"]))
	modelID := strings.TrimSpace(str(cmd.Args["model"]))
	effort := strings.TrimSpace(str(cmd.Args["effort"]))
	modeID := strings.TrimSpace(str(cmd.Args["mode"]))
	permissionRaw := strings.TrimSpace(str(cmd.Args["permission"]))
	if agentID == "" && modelID == "" && effort == "" && modeID == "" && permissionRaw == "" {
		return sessionctl.Result{ID: cmd.ID, OK: false, Error: "at least one of --agent, --model, --effort, --mode, or --permission is required"}
	}
	permission := ""
	if permissionRaw != "" {
		normalized, valid := protocol.NormalizeAgentPolicy(permissionRaw)
		if !valid {
			return sessionctl.Result{ID: cmd.ID, OK: false, Error: fmt.Sprintf("invalid permission %q; expected one of %s", permissionRaw, strings.Join(protocol.AgentPolicyValues(), ", "))}
		}
		permission = string(normalized)
	}
	if entry == nil {
		entry = &sessionConfigEntry{SessionID: id}
	}
	updated := *entry
	if agentID != "" {
		if loadDisabledAgents()[agentID] {
			return sessionctl.Result{ID: cmd.ID, OK: false, Error: fmt.Sprintf("agent %s is disabled", agentID)}
		}
		resolved := detect.CachedResolved(agentID)
		if resolved == nil {
			resolved = detect.ResolveProfile(agentID)
		}
		if resolved == nil {
			return sessionctl.Result{ID: cmd.ID, OK: false, Error: fmt.Sprintf("unknown agent: %s", agentID)}
		}
		resolvedID := strings.TrimSpace(resolved.Profile.ID)
		if updated.ProviderID != "" && updated.ProviderID != resolvedID {
			updated.ProviderID = resolvedID
			updated.ModelID = ""
			updated.ModeID = ""
			updated.AvailableModes = nil
			updated.OptionValues = nil
		} else {
			updated.ProviderID = resolvedID
		}
	}
	if modelID != "" {
		if models.IsUnsetModel(modelID) {
			updated.ModelID = ""
		} else {
			updated.ModelID = modelID
		}
		if modelID != entry.ModelID {
			updated.OptionValues = nil
		}
	}
	if effort != "" {
		configID := ""
		// Prefer an already recorded effort-like config key for this session.
		for key := range updated.OptionValues {
			lower := strings.ToLower(key)
			if strings.Contains(lower, "thought") || strings.Contains(lower, "effort") || strings.Contains(lower, "reason") {
				configID = key
				break
			}
		}
		h.mu.Lock()
		p := h.stateForLocked(updated.ProviderID)
		if p != nil && configID == "" && updated.ModelID != "" {
			for _, opt := range p.modelOptions[updated.ModelID] {
				cat := strings.ToLower(opt.Category)
				idLower := strings.ToLower(opt.ID)
				if cat == sessioncfg.CategoryThoughtLevel || strings.Contains(idLower, "thought") || strings.Contains(idLower, "effort") {
					configID = opt.ID
					break
				}
			}
		}
		var effortOption *sessioncfg.Option
		if p != nil && updated.ModelID != "" {
			for _, opt := range p.modelOptions[updated.ModelID] {
				if opt.ID == configID || (configID == "" && (strings.EqualFold(opt.Category, sessioncfg.CategoryThoughtLevel) || strings.Contains(strings.ToLower(opt.ID), "effort"))) {
					copied := opt
					effortOption = &copied
					break
				}
			}
		}
		h.mu.Unlock()
		if configID == "" {
			configID = "thought_level"
		}
		if effortOption != nil && !effortOption.Accepts(effort) {
			return sessionctl.Result{ID: cmd.ID, OK: false, Error: fmt.Sprintf("effort %q is not supported for model %s", effort, updated.ModelID)}
		}
		if updated.OptionValues == nil {
			updated.OptionValues = map[string]string{}
		}
		updated.OptionValues[configID] = effort
	}
	if modeID != "" {
		h.mu.Lock()
		p := h.stateForLocked(updated.ProviderID)
		if p != nil && len(p.agentModes.Options) > 0 && !p.agentModes.Has(modeID) {
			ids := make([]string, 0, len(p.agentModes.Options))
			for _, option := range p.agentModes.Options {
				ids = append(ids, option.ID)
			}
			h.mu.Unlock()
			return sessionctl.Result{ID: cmd.ID, OK: false, Error: fmt.Sprintf("mode %q is not available; available modes: %s", modeID, strings.Join(ids, ", "))}
		}
		h.mu.Unlock()
		updated.ModeID = modeID
	}
	if permission != "" {
		updated.Policy = permission
	}
	updated.OptionValues = cleanOptionValuesMap(updated.OptionValues)
	result, changed := h.mutateSessionConfig(id, func(e *sessionConfigEntry) bool {
		// Preserve ACP id; replace desired fields atomically.
		nextRevision := e.Revision
		*e = updated
		e.SessionID = id
		e.Revision = nextRevision
		return true
	})
	if changed {
		h.sendSessionConfig(result)
	}
	appliedNow := false
	if result != nil && result.ACPID != "" {
		runtime := h.runtimeBySession(result.ACPID)
		if runtime != nil && !h.isPrompting(runtime) && (result.ProviderID == "" || runtimeProviderID(runtime, result.ProviderID) == result.ProviderID) {
			_ = h.enqueueSessionOp(func() error {
				h.applySessionDesiredToRuntime(runtime, result)
				return nil
			})
			appliedNow = true
		}
	}
	return sessionctl.Result{ID: cmd.ID, OK: true, Data: map[string]any{
		"sessionId":            id,
		"config":               sessionConfigPayload(result),
		"availablePermissions": protocol.AgentPolicyValues(),
		"appliedNow":           appliedNow,
		"effective":            "next_turn",
		"note":                 "Changes take effect on the next turn; the current turn is not affected.",
	}}
}

func (h *Host) sessionConfigPromptPreamble(localSessionID string) string {
	id := strings.TrimSpace(localSessionID)
	if id == "" {
		return ""
	}
	binary := strings.TrimSpace(paths.RuntimeBinaryPath())
	if binary == "" {
		binary = "opensider"
	}
	cli := quoteSessionShell(binary)
	entry := h.sessionConfigEntry(id)
	if entry == nil {
		entry = h.fallbackSessionConfigFromUIState(id)
	}
	providerID, modelID, modeID := "", "", ""
	options := map[string]string(nil)
	if entry != nil {
		providerID, modelID, modeID = entry.ProviderID, entry.ModelID, entry.ModeID
		options = entry.OptionValues
	}
	var b strings.Builder
	b.WriteString("### Current session configuration\n")
	fmt.Fprintf(&b, "- Current session id: `%s`\n", id)
	if providerID != "" {
		fmt.Fprintf(&b, "- Agent: `%s`\n", providerID)
	}
	if modelID != "" {
		fmt.Fprintf(&b, "- Model: `%s`\n", modelID)
	}
	if modeID != "" {
		fmt.Fprintf(&b, "- Mode: `%s`\n", modeID)
	}
	if entry != nil && strings.TrimSpace(entry.Policy) != "" {
		fmt.Fprintf(&b, "- Permission: `%s`\n", strings.TrimSpace(entry.Policy))
	}
	if entry != nil && len(entry.AvailableModes) > 0 {
		fmt.Fprintf(&b, "- Available modes: `%s`\n", strings.Join(entry.AvailableModes, "`, `"))
	}
	if len(options) > 0 {
		keys := make([]string, 0, len(options))
		for k := range options {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		parts := make([]string, 0, len(keys))
		for _, k := range keys {
			parts = append(parts, fmt.Sprintf("%s=%s", k, options[k]))
		}
		fmt.Fprintf(&b, "- Session options: %s\n", strings.Join(parts, ", "))
	}
	fmt.Fprintf(&b, "- Inspect current configuration: `%s sessions config %s`\n", cli, id)
	fmt.Fprintf(&b, "- Permission values: `ask`, `workspace`, `auto`, `unattended`\n")
	fmt.Fprintf(&b, "- Request a switch for the next turn: `%s sessions switch %s [--agent <id>] [--model <id>] [--effort <value>] [--mode <mode-id>] [--permission <ask|workspace|auto|unattended>]`\n", cli, id)
	b.WriteString("When the user asks to switch Agent, model, effort, agent mode, or permission mode for this conversation, run the switch command for the current session id above. For `--mode` use the engine's own workflow mode id (for example `build`, `plan`, `agent`, `ask`); for `--permission` use one of `ask`, `workspace`, `auto`, `unattended`. After a successful switch, briefly tell the user what changed and that it takes effect on the next turn; do not claim the current turn already uses it. Do not switch other sessions.")
	return strings.TrimSpace(b.String())
}
