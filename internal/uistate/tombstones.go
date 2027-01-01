package uistate

import "time"

// tombstoneTTL is how long a deleted session id is remembered. It only has to outlive
// the staleness of another panel's or cached mirror's copy of the session.
const tombstoneTTL = 30 * 24 * time.Hour

func mergeTombstones(base, incoming any) map[string]time.Time {
	out := map[string]time.Time{}
	for _, raw := range []any{base, incoming} {
		entries, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		for id, value := range entries {
			at, ok := parseTime(value)
			if !ok {
				continue
			}
			if previous, seen := out[id]; !seen || at.After(previous) {
				out[id] = at
			}
		}
	}
	return out
}

// mergeGraves folds both the persisted tombstones and the legacy removedSessionIds
// signal into the authoritative tombstone map for one save. A repeated removedSessionIds
// for an id that already has a tombstone keeps the original deletion time so a session
// recreated later with the same id (newer updatedAt) is not buried again.
func mergeGraves(existing, incoming map[string]any) map[string]time.Time {
	graves := mergeTombstones(existing["deletedSessions"], incoming["deletedSessions"])
	removed := removedSessionIDSet(incoming)
	if len(removed) > 0 {
		at, ok := parseTime(incoming["savedAt"])
		if !ok {
			at = time.Now().UTC()
		}
		for id := range removed {
			if _, seen := graves[id]; !seen {
				graves[id] = at
			}
		}
	}
	return graves
}

func applyTombstones(state map[string]any, graves map[string]time.Time) {
	if pruned := pruneTombstones(graves); len(pruned) > 0 {
		state["deletedSessions"] = pruned
	} else {
		delete(state, "deletedSessions")
	}
}

// pruneTombstones drops graves old enough that no window can still be holding a stale
// copy of the session they bury.
func pruneTombstones(graves map[string]time.Time) map[string]any {
	cutoff := time.Now().Add(-tombstoneTTL)
	out := map[string]any{}
	for id, at := range graves {
		if at.Before(cutoff) {
			continue
		}
		out[id] = at.UTC().Format(time.RFC3339Nano)
	}
	return out
}

// buried reports whether a tombstone outranks this copy of the session. A session with
// no usable timestamp loses: the tombstone is an explicit user action, the session's age
// is a guess.
func buried(session map[string]any, deletedAt time.Time) bool {
	if deletedAt.IsZero() || session == nil {
		return false
	}
	at, ok := parseTime(session["updatedAt"])
	if !ok {
		return true
	}
	return !at.After(deletedAt)
}

func parseTime(value any) (time.Time, bool) {
	text, ok := value.(string)
	if !ok || text == "" {
		return time.Time{}, false
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if at, err := time.Parse(layout, text); err == nil {
			return at, true
		}
	}
	return time.Time{}, false
}
