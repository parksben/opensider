package host

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/protocol"
)

var (
	agentPrefsMu        sync.Mutex
	errLastEnabledAgent = errors.New("at least one agent must stay enabled")
)

type disabledAgentsState struct {
	IDs []string `json:"ids"`
}

func disabledAgentsPath() string {
	return filepath.Join(paths.SidebarHome(), "disabled-agents.json")
}

func loadDisabledAgents() map[string]bool {
	out := map[string]bool{}
	raw, err := os.ReadFile(disabledAgentsPath())
	if err != nil || len(raw) == 0 {
		return out
	}
	var state disabledAgentsState
	if json.Unmarshal(raw, &state) != nil {
		return out
	}
	for _, id := range state.IDs {
		if id = strings.TrimSpace(id); id != "" {
			out[id] = true
		}
	}
	return out
}

func saveDisabledAgents(disabled map[string]bool) error {
	ids := make([]string, 0, len(disabled))
	for id, isDisabled := range disabled {
		if isDisabled && strings.TrimSpace(id) != "" {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	raw, err := json.MarshalIndent(disabledAgentsState{IDs: ids}, "", "  ")
	if err != nil {
		return err
	}
	path := disabledAgentsPath()
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".disabled-agents-*")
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

func decorateAgentInfos(infos []protocol.AgentInfo) []protocol.AgentInfo {
	disabled := loadDisabledAgents()
	usage := detect.LoadAgentUsage()
	out := make([]protocol.AgentInfo, len(infos))
	for i, info := range infos {
		info.Disabled = disabled[info.ID]
		if ts := usage[info.ID]; ts > 0 {
			info.LastUsedAt = ts
		}
		out[i] = info
	}
	return out
}

func enabledAgentInfos(infos []protocol.AgentInfo) []protocol.AgentInfo {
	out := make([]protocol.AgentInfo, 0, len(infos))
	for _, info := range infos {
		if !info.Disabled && info.Installed && info.PlatformSupported {
			out = append(out, info)
		}
	}
	return out
}

func (h *Host) setAgentEnabled(id string, enabled bool) error {
	agentPrefsMu.Lock()
	defer agentPrefsMu.Unlock()
	h.mu.Lock()
	agents := append([]protocol.AgentInfo{}, h.lastAgents...)
	h.mu.Unlock()
	found := false
	for _, agent := range agents {
		if agent.ID == id {
			if !agent.Installed || !agent.PlatformSupported {
				return fmt.Errorf("agent not available")
			}
			found = true
			break
		}
	}
	if !found {
		return fmt.Errorf("agent not found")
	}
	disabled := loadDisabledAgents()
	if !enabled {
		if disabled[id] {
			return nil
		}
		remaining := 0
		for _, agent := range agents {
			if agent.ID != id && agent.Installed && agent.PlatformSupported && !disabled[agent.ID] {
				remaining++
			}
		}
		if remaining == 0 {
			return errLastEnabledAgent
		}
		disabled[id] = true
	} else {
		delete(disabled, id)
	}
	return saveDisabledAgents(disabled)
}

func (h *Host) handleAgentSetEnabled(msg map[string]any) {
	requestID := str(msg["requestId"])
	id := str(msg["id"])
	enabled, _ := msg["enabled"].(bool)
	err := h.setAgentEnabled(id, enabled)
	if err != nil {
		code := hostErrorText(err)
		if errors.Is(err, errLastEnabledAgent) {
			code = "last-agent"
		}
		h.send(map[string]any{
			"type":      "agent.enableResult",
			"requestId": requestID,
			"id":        id,
			"enabled":   enabled,
			"ok":        false,
			"error":     code,
		})
		return
	}
	h.sendAgents()
	h.send(map[string]any{
		"type":      "agent.enableResult",
		"requestId": requestID,
		"id":        id,
		"enabled":   enabled,
		"ok":        true,
	})
}
