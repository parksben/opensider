package connectors

import (
	"encoding/json"
	"strings"
	"time"
)

const (
	commandTrailMax = 24
	commandTrailTTL = 5 * time.Minute
)

type commandTrailEntry struct {
	text string
	at   time.Time
}

func flattenCommandInput(v any) string {
	var b strings.Builder
	var walk func(any)
	walk = func(value any) {
		switch item := value.(type) {
		case string:
			b.WriteString(item)
			b.WriteByte(' ')
		case []any:
			for _, child := range item {
				walk(child)
			}
		case map[string]any:
			for _, child := range item {
				walk(child)
			}
		}
	}
	walk(v)
	return strings.TrimSpace(b.String())
}

func (d *Daemon) noteCommandToolCall(sessionID string, update map[string]any) {
	sessionID = strings.TrimSpace(sessionID)
	if d == nil || sessionID == "" || update == nil {
		return
	}
	switch strings.TrimSpace(stringValue(update["sessionUpdate"])) {
	case "tool_call", "tool_call_update":
	default:
		return
	}
	text := strings.ToLower(stringValue(update["title"]) + " " + stringValue(update["kind"]))
	if flat := flattenCommandInput(update["rawInput"]); flat != "" {
		text += " " + strings.ToLower(flat)
	}
	if raw, err := json.Marshal(update["rawInput"]); err == nil {
		text += " " + strings.ToLower(string(raw))
	}
	if strings.TrimSpace(text) == "" {
		return
	}
	if len(text) > 8000 {
		text = text[:8000]
	}
	now := time.Now()
	d.commandTrailMu.Lock()
	defer d.commandTrailMu.Unlock()
	if d.commandTrail == nil {
		d.commandTrail = map[string][]commandTrailEntry{}
	}
	entries := append(d.commandTrail[sessionID], commandTrailEntry{text: text, at: now})
	if len(entries) > commandTrailMax {
		entries = entries[len(entries)-commandTrailMax:]
	}
	kept := entries[:0]
	for _, entry := range entries {
		if now.Sub(entry.at) <= commandTrailTTL {
			kept = append(kept, entry)
		}
	}
	d.commandTrail[sessionID] = kept
}

func (d *Daemon) resolveCommandSession(commandID string) string {
	if d == nil {
		return ""
	}
	commandID = strings.ToLower(strings.TrimSpace(commandID))
	now := time.Now()
	d.commandTrailMu.Lock()
	bestSession := ""
	bestAt := time.Time{}
	fallbackSession := ""
	fallbackAt := time.Time{}
	for sessionID, entries := range d.commandTrail {
		for i := len(entries) - 1; i >= 0; i-- {
			entry := entries[i]
			if now.Sub(entry.at) > commandTrailTTL {
				continue
			}
			if commandID != "" && strings.Contains(entry.text, commandID) {
				if entry.at.After(bestAt) {
					bestSession, bestAt = sessionID, entry.at
				}
				break
			}
			if strings.Contains(entry.text, "browser/commands") {
				if entry.at.After(fallbackAt) {
					fallbackSession, fallbackAt = sessionID, entry.at
				}
				break
			}
		}
	}
	if bestSession != "" {
		d.commandTrailMu.Unlock()
		return bestSession
	}
	if fallbackSession != "" {
		d.commandTrailMu.Unlock()
		return fallbackSession
	}
	d.commandTrailMu.Unlock()
	d.activeMu.Lock()
	defer d.activeMu.Unlock()
	if len(d.active) == 1 {
		for _, task := range d.active {
			if task != nil {
				return strings.TrimSpace(task.sessionID)
			}
		}
	}
	return ""
}

func stringValue(v any) string {
	s, _ := v.(string)
	return s
}
