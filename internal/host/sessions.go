package host

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/connectors"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/sessionctl"
)

const sessionPromptListLimit = 30

type sessionPromptSummary struct {
	ID          string
	Title       string
	UpdatedAt   string
	Archived    bool
	FeishuGroup string
}

func sessionControlEnv(base map[string]string) map[string]string {
	env := make(map[string]string, len(base)+1)
	for key, value := range base {
		env[key] = value
	}
	env[sessionctl.EnvControlDir] = paths.SessionControlRoot()
	return env
}

func (h *Host) startSessionCommands() {
	root := paths.SessionControlRoot()
	_ = sessionctl.TouchHostHeartbeat(root)
	go func() {
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			if err := sessionctl.TouchHostHeartbeat(root); err != nil {
				log.Log("touch session control heartbeat: " + err.Error())
			}
		}
	}()
	if err := sessionctl.Watch(context.Background(), func(cmd sessionctl.Command) {
		go h.runSessionCommand(cmd)
	}); err != nil {
		log.Log("watch session commands: " + err.Error())
	}
}

func (h *Host) runSessionCommand(cmd sessionctl.Command) {
	if cmd.Action == "config" || cmd.Action == "switch" {
		res := h.handleSessionConfigCommand(cmd)
		res.ID = cmd.ID
		root := strings.TrimSpace(cmd.Root)
		if root == "" {
			root = paths.SessionControlRoot()
		}
		if err := sessionctl.WriteResultAt(root, res); err != nil {
			log.Log("write session command result: " + err.Error())
		}
		return
	}
	timeout := 20 * time.Second
	if cmd.Action == "create" {
		timeout = 85 * time.Second
	}
	reply := make(chan sessionctl.Result, 1)
	h.sessionCmdMu.Lock()
	if h.sessionCmds == nil {
		h.sessionCmds = map[string]chan sessionctl.Result{}
	}
	h.sessionCmds[cmd.ID] = reply
	h.sessionCmdMu.Unlock()
	defer func() {
		h.sessionCmdMu.Lock()
		if h.sessionCmds[cmd.ID] == reply {
			delete(h.sessionCmds, cmd.ID)
		}
		h.sessionCmdMu.Unlock()
	}()
	h.send(map[string]any{
		"type":   "sessions.command",
		"id":     cmd.ID,
		"action": cmd.Action,
		"args":   cmd.Args,
	})
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	var res sessionctl.Result
	select {
	case res = <-reply:
	case <-timer.C:
		res = sessionctl.Result{
			ID:    cmd.ID,
			OK:    false,
			Error: "OpenSider panel did not respond; make sure the OpenSider panel is open",
		}
	}
	res.ID = cmd.ID
	root := strings.TrimSpace(cmd.Root)
	if root == "" {
		root = paths.SessionControlRoot()
	}
	if err := sessionctl.WriteResultAt(root, res); err != nil {
		log.Log("write session command result: " + err.Error())
	}
}

func (h *Host) resolveSessionCommand(msg map[string]any) {
	id := str(msg["id"])
	if id == "" {
		return
	}
	h.sessionCmdMu.Lock()
	reply := h.sessionCmds[id]
	h.sessionCmdMu.Unlock()
	if reply == nil {
		return
	}
	ok, _ := msg["ok"].(bool)
	res := sessionctl.Result{ID: id, OK: ok, Data: msg["data"], Error: str(msg["error"])}
	select {
	case reply <- res:
	default:
	}
}

func sessionPromptPreamble() string {
	binary := strings.TrimSpace(paths.RuntimeBinaryPath())
	if binary == "" {
		binary = "opensider"
	}
	cli := quoteSessionShell(binary)
	var b strings.Builder
	summaries := loadSessionPromptSummaries()
	b.WriteString("### Current regular sessions\n")
	if len(summaries) == 0 {
		b.WriteString("- (none)\n")
		return strings.TrimSpace(b.String())
	}
	limit := len(summaries)
	if limit > sessionPromptListLimit {
		limit = sessionPromptListLimit
	}
	for _, item := range summaries[:limit] {
		var meta []string
		if item.UpdatedAt != "" {
			meta = append(meta, "updated "+item.UpdatedAt)
		}
		if item.Archived {
			meta = append(meta, "archived")
		}
		if item.FeishuGroup != "" {
			meta = append(meta, "Feishu group: "+item.FeishuGroup)
		} else {
			meta = append(meta, "Feishu group: none")
		}
		fmt.Fprintf(&b, "- `%s` — %s (%s)\n", item.ID, item.Title, strings.Join(meta, "; "))
	}
	if len(summaries) > limit {
		fmt.Fprintf(&b, "- ... and %d more (use `%s sessions list` for the full list)\n", len(summaries)-limit, cli)
	}
	return strings.TrimSpace(b.String())
}

func loadSessionPromptSummaries() []sessionPromptSummary {
	path := sessionPromptStatePath()
	if path == "" {
		return nil
	}
	info, err := os.Stat(path)
	if err != nil || info.IsDir() || info.Size() > 2*1024*1024 {
		return nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var index struct {
		Sessions []map[string]any `json:"sessions"`
	}
	if err := json.Unmarshal(raw, &index); err != nil {
		return nil
	}
	bindings := map[string]string{}
	if state, err := connectors.LoadFeishuState(); err == nil && state != nil {
		for _, binding := range state.Bindings {
			if binding == nil || strings.TrimSpace(binding.SessionID) == "" {
				continue
			}
			name := singleLineText(binding.Name)
			if name == "" {
				name = binding.ChatID
			}
			bindings[binding.SessionID] = name
		}
	}
	out := make([]sessionPromptSummary, 0, len(index.Sessions))
	for _, session := range index.Sessions {
		id, _ := session["id"].(string)
		id = strings.TrimSpace(id)
		if id == "" || id == "feishu-main" {
			continue
		}
		if main, _ := session["feishuMain"].(bool); main {
			continue
		}
		title, _ := session["title"].(string)
		title = singleLineText(title)
		if title == "" {
			title = "(untitled)"
		}
		if runes := []rune(title); len(runes) > 80 {
			title = string(runes[:80]) + "…"
		}
		updated, _ := session["updatedAt"].(string)
		archived := false
		if at, _ := session["archivedAt"].(string); strings.TrimSpace(at) != "" {
			archived = true
		}
		out = append(out, sessionPromptSummary{
			ID:          id,
			Title:       title,
			UpdatedAt:   strings.TrimSpace(updated),
			Archived:    archived,
			FeishuGroup: bindings[id],
		})
	}
	return out
}

func sessionPromptStatePath() string {
	return paths.UIStatePath()
}

func singleLineText(value string) string {
	return strings.Join(strings.Fields(strings.TrimSpace(value)), " ")
}

func quoteSessionShell(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\\''") + "'"
}
