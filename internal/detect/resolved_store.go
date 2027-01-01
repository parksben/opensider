package detect

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"github.com/parksben/opensider/internal/paths"
)

type persistedResolvedItem struct {
	Command string   `json:"command"`
	Args    []string `json:"args,omitempty"`
}

type persistedResolvedFile struct {
	Items map[string]persistedResolvedItem `json:"items"`
}

func resolvedStorePath() string {
	return filepath.Join(paths.SidebarHome(), "agent-resolved.json")
}

func loadPersistedResolved() map[string]persistedResolvedItem {
	raw, err := os.ReadFile(resolvedStorePath())
	if err != nil || len(raw) == 0 {
		return map[string]persistedResolvedItem{}
	}
	var file persistedResolvedFile
	if json.Unmarshal(raw, &file) != nil || file.Items == nil {
		return map[string]persistedResolvedItem{}
	}
	out := map[string]persistedResolvedItem{}
	for id, item := range file.Items {
		id = strings.TrimSpace(id)
		if id == "" || strings.TrimSpace(item.Command) == "" {
			continue
		}
		out[id] = item
	}
	return out
}

func rememberResolvedOnDiskLocked(item ResolvedAgent) {
	id := strings.TrimSpace(item.Profile.ID)
	if id == "" || strings.TrimSpace(item.Command) == "" {
		return
	}
	items := loadPersistedResolved()
	items[id] = persistedResolvedItem{Command: item.Command, Args: append([]string(nil), item.Args...)}
	_ = writeJSONAtomic(resolvedStorePath(), persistedResolvedFile{Items: items})
}

func forgetResolvedOnDiskLocked(ids []string) {
	if len(ids) == 0 {
		return
	}
	items := loadPersistedResolved()
	changed := false
	for _, raw := range ids {
		id := strings.TrimSpace(raw)
		if id == "" {
			continue
		}
		if _, ok := items[id]; ok {
			delete(items, id)
			changed = true
		}
	}
	if !changed {
		return
	}
	_ = writeJSONAtomic(resolvedStorePath(), persistedResolvedFile{Items: items})
}

func persistedResolvedForLocked(id string) *ResolvedAgent {
	items := loadPersistedResolved()
	saved, ok := items[strings.TrimSpace(id)]
	if !ok || !isExecutable(saved.Command) {
		return nil
	}
	profile := ProfileByID(id)
	if profile == nil {
		profile = catalogProfileByID(id)
	}
	if profile == nil {
		return nil
	}
	return &ResolvedAgent{
		Profile: *profile,
		Command: saved.Command,
		Args:    append([]string(nil), saved.Args...),
	}
}
