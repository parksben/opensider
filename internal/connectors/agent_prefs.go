package connectors

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"github.com/parksben/opensider/internal/paths"
)

// disabledAgentIDs mirrors the host's disabled-agents.json so daemon-side
// fallbacks never pick an Agent the user turned off.
func disabledAgentIDs() map[string]bool {
	out := map[string]bool{}
	raw, err := os.ReadFile(filepath.Join(paths.SidebarHome(), "disabled-agents.json"))
	if err != nil {
		return out
	}
	var state struct {
		IDs []string `json:"ids"`
	}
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
