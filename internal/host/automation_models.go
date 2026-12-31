package host

import (
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/automation"
	"github.com/parksben/opensider/internal/protocol"
)

const automationModelCacheTTL = 5 * time.Minute

type automationModelCacheEntry struct {
	models  []protocol.AgentModel
	expires time.Time
}

var (
	automationModelsMu    sync.Mutex
	automationModelsCache = map[string]automationModelCacheEntry{}
)

func listAutomationModels(providerID string, refresh bool) ([]protocol.AgentModel, error) {
	providerID = strings.TrimSpace(providerID)
	if providerID == "" {
		return []protocol.AgentModel{}, fmt.Errorf("agent is required")
	}
	now := time.Now()
	automationModelsMu.Lock()
	entry, hasEntry := automationModelsCache[providerID]
	if !refresh && hasEntry && now.Before(entry.expires) {
		found := append([]protocol.AgentModel{}, entry.models...)
		automationModelsMu.Unlock()
		return found, nil
	}
	automationModelsMu.Unlock()
	found, err := automation.ListAgentModels(providerID)
	if err != nil {
		if hasEntry && len(entry.models) > 0 {
			return append([]protocol.AgentModel{}, entry.models...), nil
		}
		return []protocol.AgentModel{}, err
	}
	if len(found) == 0 && hasEntry && len(entry.models) > 0 {
		return append([]protocol.AgentModel{}, entry.models...), nil
	}
	if found == nil {
		found = []protocol.AgentModel{}
	}
	automationModelsMu.Lock()
	automationModelsCache[providerID] = automationModelCacheEntry{
		models:  append([]protocol.AgentModel{}, found...),
		expires: time.Now().Add(automationModelCacheTTL),
	}
	automationModelsMu.Unlock()
	return found, nil
}

func (h *Host) handleAutomationModels(msg map[string]any) {
	requestID := str(msg["requestId"])
	if requestID == "" {
		return
	}
	providerID := str(msg["providerId"])
	reply := map[string]any{
		"type":       "automation.models",
		"requestId":  requestID,
		"providerId": providerID,
	}
	found, err := listAutomationModels(providerID, boolFlag(msg["refresh"]))
	if found == nil {
		found = []protocol.AgentModel{}
	}
	reply["models"] = found
	if err != nil {
		reply["error"] = err.Error()
	}
	h.send(reply)
}
