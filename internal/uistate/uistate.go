package uistate

import (
	"encoding/json"
	"os"
	"sync"

	"github.com/parksben/opensider/internal/paths"
)

// writeMu serializes mirror writes. The host handles each incoming frame in its
// own goroutine, so a state upload and an archive request can overlap; without
// the lock two writeSplit calls could interleave the index and session files.
var writeMu sync.Mutex

type File struct {
	Version  int              `json:"version"`
	SavedAt  string           `json:"savedAt,omitempty"`
	Sessions []map[string]any `json:"sessions"`
}

func LoadRaw() (json.RawMessage, bool) {
	raw, err := os.ReadFile(paths.UIStatePath())
	if err != nil || len(raw) == 0 {
		return nil, false
	}
	if !json.Valid(raw) {
		return nil, false
	}
	return raw, true
}

func LoadMap() (map[string]any, bool) {
	state, _, err := loadSplit(paths.UIStatePath())
	if err != nil {
		// Splitting failed before the original was touched. Keep serving the
		// inline file so the panel still has its history.
		return readMap(paths.UIStatePath())
	}
	if state == nil {
		return nil, false
	}
	return state, true
}

func HasHistory(state map[string]any) bool {
	if state == nil {
		return false
	}
	raw, ok := state["sessions"].([]any)
	if !ok {
		return false
	}
	for _, item := range raw {
		session, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if str(session["archivedAt"]) != "" {
			// 归档会话只有元数据，但它的正文还在 sessions/<id>.json；不能把它当成空状态。
			return true
		}
		if str(session["acpSessionId"]) != "" {
			return true
		}
		if providers, ok := session["acpByProvider"].(map[string]any); ok && len(providers) > 0 {
			return true
		}
		if messages, ok := session["messages"].([]any); ok && len(messages) > 0 {
			return true
		}
	}
	return false
}

func Save(state map[string]any) error {
	if state == nil {
		return nil
	}
	writeMu.Lock()
	defer writeMu.Unlock()
	path := paths.UIStatePath()
	if patch, _ := state["patch"].(bool); patch {
		return savePatch(path, state)
	}
	existing, hashes, err := loadSplit(path)
	if err != nil {
		return err
	}
	explicitDeletion := len(mergeTombstones(nil, state["deletedSessions"])) > 0 || len(removedSessionIDSet(state)) > 0
	// An empty first frame after a reinstall must not wipe the mirror.
	if !HasHistory(state) && HasHistory(existing) && !explicitDeletion {
		return nil
	}
	if existing == nil {
		existing = map[string]any{"version": 1}
	}
	graves := mergeGraves(existing, state)
	if checkpoint, _ := state["checkpoint"].(bool); checkpoint {
		items := sessionList(existing["sessions"])
		for _, incoming := range sessionList(state["sessions"]) {
			found := false
			for i, item := range items {
				if str(item["id"]) == str(incoming["id"]) {
					items[i] = incoming
					found = true
					break
				}
			}
			if !found {
				items = append(items, incoming)
			}
		}
		filtered := make([]any, 0, len(items))
		for _, item := range items {
			if buried(item, graves[str(item["id"])]) {
				continue
			}
			filtered = append(filtered, item)
		}
		existing["sessions"] = filtered
		existing["savedAt"] = state["savedAt"]
		applyTombstones(existing, graves)
		return writeSplit(path, existing, hashes)
	}
	// Recovery imports and sessions missing from a partial/stale panel snapshot must
	// survive a save. Only tombstoned ids (including legacy removedSessionIds) are dropped.
	incoming := sessionList(state["sessions"])
	seen := map[string]bool{}
	mergedSessions := make([]any, 0, len(incoming))
	for _, item := range incoming {
		id := str(item["id"])
		if id != "" {
			if seen[id] {
				continue
			}
			seen[id] = true
		}
		if buried(item, graves[id]) {
			continue
		}
		mergedSessions = append(mergedSessions, item)
	}
	for _, item := range sessionList(existing["sessions"]) {
		id := str(item["id"])
		if id == "" || seen[id] || buried(item, graves[id]) {
			continue
		}
		seen[id] = true
		mergedSessions = append(mergedSessions, item)
	}
	state["sessions"] = mergedSessions
	applyTombstones(state, graves)
	delete(state, "removedSessionIds")
	return writeSplit(path, state, hashes)
}

func str(v any) string {
	s, _ := v.(string)
	return s
}
