package uistate

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
)

// loadIndex reads the mirror index without hydrating session bodies. Incremental
// uploads only need metadata and hashes for untouched sessions; loading a 50MB
// transcript just to skip rewriting it would defeat the patch path.
func loadIndex(path string) (map[string]any, map[string]string, error) {
	state, ok := readMap(path)
	if !ok {
		if recovery, exists := readMap(filepath.Join(filepath.Dir(path), "recovered-sessions.json")); exists {
			// Recovery imports arrive with inline bodies; split them once so the index
			// stays metadata-only and later patches keep untouched transcripts intact.
			recovered := map[string]any{"version": 1, "savedAt": recovery["savedAt"], "sessions": recovery["sessions"]}
			if err := writeSplit(path, recovered, nil); err != nil {
				return nil, nil, err
			}
			state, ok = readMap(path)
			if !ok {
				return nil, nil, nil
			}
		} else {
			return nil, nil, nil
		}
	}
	if hasInlineBodies(state) {
		return loadSplit(path)
	}
	return state, indexHashes(state), nil
}

func savePatch(path string, state map[string]any) error {
	existing, hashes, err := loadIndex(path)
	if err != nil {
		return err
	}
	if existing == nil {
		existing = map[string]any{"version": 1}
	}

	sessionOrder := stringSlice(state["sessionOrder"])
	incomingList := sessionList(state["sessions"])
	incomingByID := make(map[string]map[string]any, len(incomingList))
	for _, session := range incomingList {
		if id := str(session["id"]); id != "" {
			incomingByID[id] = session
		}
	}
	existingSessions := sessionList(existing["sessions"])
	existingByID := make(map[string]map[string]any, len(existingSessions))
	for _, session := range existingSessions {
		if id := str(session["id"]); id != "" {
			existingByID[id] = session
		}
	}
	if sessionOrder == nil {
		for _, session := range existingSessions {
			if id := str(session["id"]); id != "" {
				sessionOrder = append(sessionOrder, id)
			}
		}
		for _, session := range incomingList {
			id := str(session["id"])
			if id == "" || containsString(sessionOrder, id) {
				continue
			}
			sessionOrder = append(sessionOrder, id)
		}
	}

	graves := mergeGraves(existing, state)
	removed := removedSessionIDSet(state)
	merged := map[string]any{"version": 1}
	for key, value := range state {
		switch key {
		case "sessions", "sessionOrder", "patch", "checkpoint", "removedSessionIds", "deletedSessions":
			continue
		}
		merged[key] = value
	}
	if _, ok := merged["savedAt"]; !ok {
		if savedAt, exists := existing["savedAt"]; exists {
			merged["savedAt"] = savedAt
		}
	}
	applyTombstones(merged, graves)

	result := make([]any, 0, len(sessionOrder))
	keep := map[string]bool{}
	seen := map[string]bool{}
	for _, id := range sessionOrder {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		file, hasFile := sessionFile(path, id)
		if incoming, ok := incomingByID[id]; ok {
			if buried(incoming, graves[id]) {
				if old, exists := existingByID[id]; exists && !buried(old, graves[id]) {
					result = append(result, old)
					if hasFile && fileExists(file) {
						keep[filepath.Base(file)] = true
					}
				}
				continue
			}
			if archived(incoming) {
				// Archived transcripts live on under sessions/<id>.json; never overwrite
				// them with the panel's empty body.
				meta, _ := splitSession(incoming)
				prevHash := hashes[id]
				if prevHash == "" {
					if old, exists := existingByID[id]; exists {
						prevHash = str(old["bodyHash"])
					}
				}
				if prevHash != "" {
					meta["bodyHash"] = prevHash
				}
				result = append(result, meta)
				if hasFile && fileExists(file) {
					keep[filepath.Base(file)] = true
				}
				continue
			}
			meta, body := splitSession(incoming)
			raw, err := json.Marshal(body)
			if err != nil {
				return err
			}
			raw = append(raw, '\n')
			sum := sha256.Sum256(raw)
			hash := hex.EncodeToString(sum[:])
			meta["bodyHash"] = hash
			if hasFile {
				if hashes[id] != hash || !fileExists(file) {
					if err := writeAtomic(file, raw); err != nil {
						return err
					}
				}
				keep[filepath.Base(file)] = true
			}
			result = append(result, meta)
			continue
		}
		if old, ok := existingByID[id]; ok {
			if buried(old, graves[id]) {
				continue
			}
			result = append(result, old)
			if hasFile && fileExists(file) {
				keep[filepath.Base(file)] = true
			}
		}
	}
	// A panel that only holds a partial local cache must never delete sessions it has
	// not seen. Preserve every existing session missing from this patch unless the
	// panel explicitly listed it in removedSessionIds. Recovery imports are covered by
	// the same rule.
	for _, old := range existingSessions {
		id := str(old["id"])
		if id == "" || seen[id] || removed[id] || buried(old, graves[id]) {
			continue
		}
		result = append(result, old)
		if file, ok := sessionFile(path, id); ok && fileExists(file) {
			keep[filepath.Base(file)] = true
		}
	}
	// Recovery imports must survive a save from a panel that predates the import.
	merged["sessions"] = result
	raw, err := json.MarshalIndent(merged, "", "  ")
	if err != nil {
		return err
	}
	if err := writeAtomic(path, append(raw, '\n')); err != nil {
		return err
	}
	removeOrphans(path, keep)
	return nil
}

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func stringSlice(value any) []string {
	items, ok := value.([]any)
	if !ok {
		if strings, ok := value.([]string); ok {
			return strings
		}
		return nil
	}
	out := make([]string, 0, len(items))
	for _, item := range items {
		if id := str(item); id != "" {
			out = append(out, id)
		}
	}
	return out
}

func containsString(items []string, wanted string) bool {
	for _, item := range items {
		if item == wanted {
			return true
		}
	}
	return false
}

func removedSessionIDSet(state map[string]any) map[string]bool {
	out := map[string]bool{}
	raw, ok := state["removedSessionIds"].([]any)
	if !ok {
		return out
	}
	for _, item := range raw {
		if id := str(item); id != "" {
			out[id] = true
		}
	}
	return out
}
