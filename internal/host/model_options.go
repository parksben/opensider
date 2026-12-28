package host

import (
	"errors"

	"github.com/parksben/opensider/internal/acp"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/models"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/sessioncfg"
)

func cloneSessionOptions(options []sessioncfg.Option) []sessioncfg.Option {
	if options == nil {
		return nil
	}
	out := make([]sessioncfg.Option, len(options))
	for i, option := range options {
		out[i] = option
		if option.Values != nil {
			out[i].Values = append([]sessioncfg.Value(nil), option.Values...)
		}
	}
	return out
}

func (h *Host) cacheModelOptionsLocked(modelID string, options []sessioncfg.Option) {
	if modelID == "" {
		return
	}
	if h.modelOptions == nil {
		h.modelOptions = map[string][]sessioncfg.Option{}
	}
	h.modelOptions[modelID] = cloneSessionOptions(pushableOptions(options))
}

func (h *Host) preparedRuntime() *acpRuntime {
	h.mu.Lock()
	runtimes := append([]*acpRuntime{}, h.runtimes...)
	h.mu.Unlock()
	for _, runtime := range runtimes {
		if runtime == nil || runtime.utility || runtime.client == nil || runtime.prepared == nil {
			continue
		}
		if h.isPrompting(runtime) {
			continue
		}
		if runtime.client.GetSessionID() != runtime.prepared.SessionID {
			continue
		}
		return runtime
	}
	return nil
}

func (h *Host) publishCachedAgentOptions(modelID string) bool {
	if modelID == "" {
		return false
	}
	h.mu.Lock()
	cached, ok := h.modelOptions[modelID]
	if !ok || h.catalog.CurrentID != modelID {
		h.mu.Unlock()
		return false
	}
	options := cloneSessionOptions(cached)
	pinned := h.pinnedOptions[modelID]
	for i := range options {
		if value := pinned[options[i].ID]; value != "" && options[i].Accepts(value) {
			options[i].Current = value
		}
	}
	h.agentOptions = options
	h.agentModelID = modelID
	h.mu.Unlock()
	h.sendAgentOptions()
	return true
}

func (h *Host) applyVirtualModel(modelID string) {
	if modelID == "" || models.IsUnsetModel(modelID) {
		return
	}
	applied := false
	_ = h.enqueueSessionOp(func() error {
		runtime := h.preparedRuntime()
		if runtime == nil {
			return nil
		}
		if err := h.applyModel(runtime, modelID); err != nil {
			log.Log("apply model skipped: " + err.Error())
			return nil
		}
		applied = true
		return nil
	})
	if applied {
		return
	}
	if h.publishCachedAgentOptions(modelID) {
		return
	}
	h.startOptionsProbe(modelID)
}

func (h *Host) applyVirtualAgentOption(model, configID, value string) bool {
	if model == "" || configID == "" || value == "" {
		return false
	}
	applied := false
	_ = h.enqueueSessionOp(func() error {
		runtime := h.preparedRuntime()
		if runtime == nil || runtime.client == nil {
			return nil
		}
		options := runtime.client.SessionOptions()
		if current, ok := sessioncfg.LookupModel(options); ok && current.Current != "" && current.Current != model {
			return nil
		}
		option, ok := sessioncfg.ByID(options, configID)
		if !ok || !option.Accepts(value) {
			return nil
		}
		runtime.client.ApplyPinnedOptionsForModel(model)
		h.refreshAgentOptions(runtime)
		applied = true
		return nil
	})
	if applied {
		return true
	}
	h.mu.Lock()
	cached, ok := h.modelOptions[model]
	if ok {
		updated := cloneSessionOptions(cached)
		changed := false
		for i := range updated {
			if updated[i].ID == configID && updated[i].Accepts(value) {
				updated[i].Current = value
				changed = true
			}
		}
		if changed {
			h.modelOptions[model] = updated
			h.mu.Unlock()
			return h.publishCachedAgentOptions(model)
		}
	}
	h.mu.Unlock()
	return false
}

func (h *Host) startOptionsProbe(modelID string) {
	if modelID == "" || models.IsUnsetModel(modelID) {
		return
	}
	h.optionsProbeMu.Lock()
	if h.optionsProbeActive {
		h.optionsProbeNext = modelID
		h.optionsProbeMu.Unlock()
		return
	}
	h.optionsProbeActive = true
	h.optionsProbeMu.Unlock()
	go func(first string) {
		model := first
		for model != "" {
			h.probeModelOptions(model)
			h.optionsProbeMu.Lock()
			next := h.optionsProbeNext
			h.optionsProbeNext = ""
			if next == "" {
				h.mu.Lock()
				desired := h.catalog.CurrentID
				_, cached := h.modelOptions[desired]
				h.mu.Unlock()
				if desired != "" && !models.IsUnsetModel(desired) && desired != model && !cached {
					next = desired
				}
			}
			if next == "" {
				h.optionsProbeActive = false
			}
			h.optionsProbeMu.Unlock()
			model = next
		}
	}(modelID)
}

func (h *Host) startProbeClient() (*acp.Client, error) {
	h.mu.Lock()
	agent := h.currentAgent
	policy := h.currentPolicy
	pinnedMode := h.pinnedMode
	pinnedOptions := h.pinnedOptions
	h.mu.Unlock()
	if agent == nil {
		return nil, errors.New("no agent selected")
	}
	client := acp.New(acp.Launch{
		Command: agent.Command,
		Args:    agent.Args,
		Cwd:     paths.WorkspaceDir(),
		Env:     sessionControlEnv(agent.Profile.Env),
		Auth:    agent.Profile.Auth,
		Profile: agent.Profile,
	}, acp.Handlers{})
	client.SetPolicy(policy)
	client.SetPinnedMode(pinnedMode)
	client.SetPinnedOptionsByModel(pinnedOptions)
	if err := client.Start(); err != nil {
		return nil, err
	}
	if err := client.Initialize(); err != nil {
		client.Stop()
		return nil, err
	}
	return client, nil
}

func (h *Host) probeModelOptions(modelID string) {
	h.mu.Lock()
	seq := h.connectSeq
	ready := h.hostState == "ready" && h.currentAgent != nil
	configID := h.catalog.ModelConfigID
	desired := h.catalog.CurrentID
	h.mu.Unlock()
	if !ready || desired != modelID {
		return
	}
	client, err := h.startProbeClient()
	if err != nil {
		log.Log("model options probe skipped: " + err.Error())
		return
	}
	defer client.Stop()
	if h.connectInvalid(seq) {
		return
	}
	if _, err := client.CreateSession(); err != nil {
		log.Log("model options probe session failed: " + err.Error())
		return
	}
	if configID == "" {
		configID = "model"
	}
	if _, err := client.SetModel(modelID, configID); err != nil {
		log.Log("model options probe model failed: " + err.Error())
		return
	}
	options := client.SessionOptions()
	h.mu.Lock()
	if h.connectSeq != seq || h.hostState != "ready" {
		h.mu.Unlock()
		return
	}
	h.cacheModelOptionsLocked(modelID, options)
	h.mu.Unlock()
	h.publishCachedAgentOptions(modelID)
}
