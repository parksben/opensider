package host

import (
	"errors"
	"strings"

	"github.com/parksben/opensider/internal/acp"
	"github.com/parksben/opensider/internal/detect"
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

func (h *Host) cacheModelOptionsForLocked(p *providerState, modelID string, options []sessioncfg.Option) {
	if p == nil || modelID == "" {
		return
	}
	if p.modelOptions == nil {
		p.modelOptions = map[string][]sessioncfg.Option{}
	}
	p.modelOptions[modelID] = cloneSessionOptions(pushableOptions(options))
}

func (h *Host) preparedRuntimeFor(providerID string) *acpRuntime {
	id := strings.TrimSpace(providerID)
	h.mu.Lock()
	runtimes := append([]*acpRuntime{}, h.runtimes...)
	h.mu.Unlock()
	// Prefer the active provider when no explicit provider was supplied.
	if id == "" {
		h.mu.Lock()
		id = h.activeProvider
		h.mu.Unlock()
	}
	for _, runtime := range runtimes {
		if runtime == nil || runtime.utility || runtime.client == nil || runtime.prepared == nil {
			continue
		}
		if id != "" && runtimeProviderID(runtime, id) != id {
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

func (h *Host) publishCachedAgentOptions(providerID, modelID string) bool {
	if modelID == "" {
		return false
	}
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	if p == nil {
		h.mu.Unlock()
		return false
	}
	cached, ok := p.modelOptions[modelID]
	if !ok || p.catalog.CurrentID != modelID {
		h.mu.Unlock()
		return false
	}
	options := cloneSessionOptions(cached)
	pinned := p.pinnedOptions[modelID]
	for i := range options {
		if value := pinned[options[i].ID]; value != "" && options[i].Accepts(value) {
			options[i].Current = value
		}
	}
	p.agentOptions = options
	p.agentModelID = modelID
	if h.activeProvider == providerID {
		h.agentOptions = options
		h.agentModelID = modelID
	}
	h.mu.Unlock()
	h.sendAgentOptionsFor(providerID)
	return true
}

func (h *Host) applyVirtualModel(modelID, providerID string) {
	if modelID == "" || models.IsUnsetModel(modelID) {
		return
	}
	if strings.TrimSpace(providerID) == "" {
		h.mu.Lock()
		providerID = h.activeProvider
		h.mu.Unlock()
	}
	applied := false
	_ = h.enqueueSessionOp(func() error {
		runtime := h.preparedRuntimeFor(providerID)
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
	if h.publishCachedAgentOptions(providerID, modelID) {
		return
	}
	h.startOptionsProbe(modelID, providerID)
}

func (h *Host) applyVirtualAgentOption(model, configID, value, providerID string) bool {
	if model == "" || configID == "" || value == "" {
		return false
	}
	applied := false
	_ = h.enqueueSessionOp(func() error {
		runtime := h.preparedRuntimeFor(providerID)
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
	p := h.stateForLocked(providerID)
	if p == nil {
		h.mu.Unlock()
		return false
	}
	cached, ok := p.modelOptions[model]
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
			p.modelOptions[model] = updated
			h.mu.Unlock()
			return h.publishCachedAgentOptions(providerID, model)
		}
	}
	h.mu.Unlock()
	return false
}

func (h *Host) startOptionsProbe(modelID, providerID string) {
	if modelID == "" || models.IsUnsetModel(modelID) {
		return
	}
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	if p == nil {
		h.mu.Unlock()
		return
	}
	if p.optionsProbeActive {
		p.optionsProbeNext = modelID
		h.mu.Unlock()
		return
	}
	p.optionsProbeActive = true
	h.mu.Unlock()
	go func(first string) {
		model := first
		for model != "" {
			h.probeModelOptions(model, providerID)
			h.mu.Lock()
			p := h.stateForLocked(providerID)
			next := ""
			if p != nil {
				next = p.optionsProbeNext
				p.optionsProbeNext = ""
				if next == "" {
					desired := p.catalog.CurrentID
					_, cached := p.modelOptions[desired]
					if desired != "" && !models.IsUnsetModel(desired) && desired != model && !cached {
						next = desired
					}
				}
				if next == "" {
					p.optionsProbeActive = false
				}
			}
			h.mu.Unlock()
			model = next
		}
	}(modelID)
}

func (h *Host) startProbeClient(providerID string) (*acp.Client, error) {
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	var agent *detect.ResolvedAgent
	policy := h.currentPolicy
	var pinnedMode string
	var pinnedOptions map[string]map[string]string
	if p != nil {
		agent = p.agent
		pinnedMode = p.pinnedMode
		pinnedOptions = p.pinnedOptions
		if p.policy != "" {
			policy = p.policy
		}
	}
	if agent == nil {
		agent = h.currentAgent
	}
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
	if policy != "" {
		client.SetPolicy(policy)
	}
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

func (h *Host) probeModelOptions(modelID, providerID string) {
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	if p == nil {
		h.mu.Unlock()
		return
	}
	seq := p.connectSeq
	ready := p.agent != nil
	configID := p.catalog.ModelConfigID
	desired := p.catalog.CurrentID
	h.mu.Unlock()
	if !ready || desired != modelID {
		return
	}
	client, err := h.startProbeClient(providerID)
	if err != nil {
		log.Log("model options probe skipped: " + err.Error())
		return
	}
	defer client.Stop()
	h.mu.Lock()
	p = h.stateForLocked(providerID)
	stale := p == nil || p.connectSeq != seq
	h.mu.Unlock()
	if stale {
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
	p = h.stateForLocked(providerID)
	if p == nil || p.connectSeq != seq {
		h.mu.Unlock()
		return
	}
	h.cacheModelOptionsForLocked(p, modelID, options)
	h.mu.Unlock()
	h.publishCachedAgentOptions(providerID, modelID)
}
