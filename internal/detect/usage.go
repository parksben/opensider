package detect

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

type agentUsageFile struct {
	LastUsedAt map[string]int64 `json:"lastUsedAt"`
}

var agentUsageMu sync.Mutex

func AgentUsagePath() string {
	return filepath.Join(paths.SidebarHome(), "agent-usage.json")
}

func LoadAgentUsage() map[string]int64 {
	raw, err := os.ReadFile(AgentUsagePath())
	if err != nil || len(raw) == 0 {
		return map[string]int64{}
	}
	var file agentUsageFile
	if json.Unmarshal(raw, &file) != nil || file.LastUsedAt == nil {
		return map[string]int64{}
	}
	out := make(map[string]int64, len(file.LastUsedAt))
	for id, ts := range file.LastUsedAt {
		id = strings.TrimSpace(id)
		if id != "" && ts > 0 {
			out[id] = ts
		}
	}
	return out
}

func RecordAgentUsage(id string, at time.Time) (int64, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return 0, nil
	}
	ts := at.UnixMilli()
	if ts <= 0 {
		ts = time.Now().UnixMilli()
	}
	agentUsageMu.Lock()
	defer agentUsageMu.Unlock()
	usage := LoadAgentUsage()
	if usage[id] >= ts {
		return usage[id], nil
	}
	usage[id] = ts
	err := writeJSONAtomic(AgentUsagePath(), agentUsageFile{LastUsedAt: usage})
	return ts, err
}
