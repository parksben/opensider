package host

import (
	"encoding/json"
	"github.com/parksben/opensider/internal/connectors"
	"time"
)

func (h *Host) delegateFeishuInteraction(runtime *acpRuntime, rpcID int, kind string, params map[string]any) bool {
	h.mu.Lock()
	policy := h.currentPolicy
	store := h.sessionConfigStore
	h.mu.Unlock()
	if kind == "permission" && (policy == "auto" || policy == "unattended") {
		if option := interactionAllowOption(params); option != "" {
			runtime.client.Respond(rpcID, map[string]any{"outcome": map[string]any{"outcome": "selected", "optionId": option}})
			return true
		}
	}
	if store == nil {
		return false
	}
	acpID := runtime.client.GetSessionID()
	localID := ""
	store.mu.Lock()
	for id, entry := range store.entries {
		if entry != nil && entry.ACPID == acpID {
			localID = id
			break
		}
	}
	store.mu.Unlock()
	if localID == "" {
		return false
	}
	connector, err := h.ensureConnectorStore().Get(connectors.IDFeishu)
	if err != nil || connector == nil || !connector.Enabled {
		return false
	}
	state, err := connectors.LoadFeishuState()
	if err != nil || connectors.BindingBySession(state, localID) == nil {
		return false
	}
	client, err := connectors.DialIPC()
	if err != nil {
		return false
	}
	// One long-lived request per interaction; keep the shared daemon control channel free.
	go func() {
		var result any
		{
			defer client.Close()
			raw, callErr := client.CallTimeout(11*time.Minute, "feishu.hostInteraction", map[string]any{"sessionId": localID, "kind": kind, "params": params})
			if callErr == nil {
				_ = json.Unmarshal(raw, &result)
			}
		}
		if result == nil {
			result = map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}
		}
		runtime.client.Respond(rpcID, result)
	}()
	return true
}

func interactionAllowOption(params map[string]any) string {
	options, _ := params["options"].([]any)
	for _, raw := range options {
		option, _ := raw.(map[string]any)
		if str(option["kind"]) == "allow_once" || str(option["kind"]) == "allow_always" {
			return str(option["optionId"])
		}
	}
	return ""
}
