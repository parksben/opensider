package host

import (
	"strings"
	"time"

	"github.com/parksben/opensider/internal/acp"
	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/models"
	"github.com/parksben/opensider/internal/modes"
	"github.com/parksben/opensider/internal/protocol"
	"github.com/parksben/opensider/internal/sessioncfg"
)

// providerState holds everything that used to be panel-global but belongs to one Agent:
// its catalog, pinned mode/options and option caches. The Host keeps the currently
// selected provider mirrored in the legacy fields on Host so existing callers/tests keep
// working, while background runtimes touch only their own provider state.
type providerState struct {
	id string

	agent *detect.ResolvedAgent

	catalog        models.Catalog
	pendingModelID string

	agentModes    modes.Target
	hasAgentModes bool
	pinnedMode    string

	agentOptions  []sessioncfg.Option
	pinnedOptions map[string]map[string]string
	agentModelID  string
	modelOptions  map[string][]sessioncfg.Option

	optionsProbeActive bool
	optionsProbeNext   string

	modelsRefreshedAt   time.Time
	modelsRefreshActive bool
	modelsRefreshQueued bool

	previousAgent    *detect.ResolvedAgent
	connectingClient *acp.Client
	connectSeq       int
	policy           protocol.AgentPolicy
}

func newProviderState(id string) *providerState {
	return &providerState{
		id:            id,
		catalog:       models.Catalog{ModelConfigID: "model"},
		modelOptions:  map[string][]sessioncfg.Option{},
		pinnedOptions: map[string]map[string]string{},
	}
}

func (h *Host) stateForLocked(providerID string) *providerState {
	id := strings.TrimSpace(providerID)
	if id == "" {
		id = h.activeProvider
	}
	if id == "" && h.currentAgent != nil {
		id = strings.TrimSpace(h.currentAgent.Profile.ID)
	}
	if id == "" {
		return nil
	}
	if h.providers == nil {
		h.providers = map[string]*providerState{}
	}
	p := h.providers[id]
	if p == nil {
		p = newProviderState(id)
		if h.activeProvider == "" && h.currentAgent != nil {
			// Seed from a legacy Host constructed directly in tests.
			p.agent = h.currentAgent
			p.catalog = h.catalog
			p.pendingModelID = h.pendingModelID
			p.agentModes = h.agentModes
			p.hasAgentModes = h.hasAgentModes
			p.pinnedMode = h.pinnedMode
			p.agentOptions = h.agentOptions
			p.pinnedOptions = h.pinnedOptions
			p.agentModelID = h.agentModelID
			p.modelOptions = h.modelOptions
			h.activeProvider = id
		}
		h.providers[id] = p
	}
	return p
}

func (h *Host) saveActiveLocked() {
	if h.activeProvider == "" {
		return
	}
	p := h.stateForLocked(h.activeProvider)
	if p == nil {
		return
	}
	p.agent = h.currentAgent
	p.catalog = h.catalog
	p.pendingModelID = h.pendingModelID
	p.agentModes = h.agentModes
	p.hasAgentModes = h.hasAgentModes
	p.pinnedMode = h.pinnedMode
	p.agentOptions = h.agentOptions
	p.pinnedOptions = h.pinnedOptions
	p.agentModelID = h.agentModelID
	p.modelOptions = h.modelOptions
}

func (h *Host) loadActiveLocked(providerID string) {
	id := strings.TrimSpace(providerID)
	if id == "" || id == h.activeProvider {
		return
	}
	h.saveActiveLocked()
	p := h.stateForLocked(id)
	h.activeProvider = id
	h.currentAgent = p.agent
	h.catalog = p.catalog
	if h.catalog.ModelConfigID == "" {
		h.catalog.ModelConfigID = "model"
	}
	h.pendingModelID = p.pendingModelID
	h.agentModes = p.agentModes
	h.hasAgentModes = p.hasAgentModes
	h.pinnedMode = p.pinnedMode
	h.agentOptions = p.agentOptions
	h.pinnedOptions = p.pinnedOptions
	h.agentModelID = p.agentModelID
	h.modelOptions = p.modelOptions
}

func (h *Host) activateProvider(providerID string) {
	h.mu.Lock()
	if strings.TrimSpace(providerID) != "" {
		h.loadActiveLocked(providerID)
	}
	h.mu.Unlock()
}

func (h *Host) syncActiveStateLocked() {
	if h.activeProvider == "" {
		return
	}
	p := h.stateForLocked(h.activeProvider)
	if p == nil {
		return
	}
	p.agent = h.currentAgent
	p.catalog = h.catalog
	p.pendingModelID = h.pendingModelID
	p.agentModes = h.agentModes
	p.hasAgentModes = h.hasAgentModes
	p.pinnedMode = h.pinnedMode
	p.agentOptions = h.agentOptions
	p.pinnedOptions = h.pinnedOptions
	p.agentModelID = h.agentModelID
	p.modelOptions = h.modelOptions
}

func (h *Host) providerState(runtime *acpRuntime) *providerState {
	if runtime == nil {
		return nil
	}
	id := strings.TrimSpace(runtime.providerID)
	if id == "" {
		if runtime.client != nil {
			// Legacy runtimes created before provider tagging belong to the active provider.
			id = h.activeProvider
		}
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.stateForLocked(id)
}

func runtimeProviderID(runtime *acpRuntime, fallback string) string {
	if runtime != nil && strings.TrimSpace(runtime.providerID) != "" {
		return strings.TrimSpace(runtime.providerID)
	}
	return strings.TrimSpace(fallback)
}

func (h *Host) runtimeForProvider(providerID string) *acpRuntime {
	id := strings.TrimSpace(providerID)
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, runtime := range h.runtimes {
		if runtime.utility {
			continue
		}
		if id == "" || runtimeProviderID(runtime, h.activeProvider) == id {
			return runtime
		}
	}
	return nil
}

func providerIDFromMsg(msg map[string]any) string {
	id := strings.TrimSpace(str(msg["providerId"]))
	if id != "" {
		return id
	}
	return strings.TrimSpace(str(msg["providerID"]))
}
