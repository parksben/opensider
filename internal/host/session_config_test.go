package host

import (
	"os"
	"strings"
	"testing"

	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/sessionctl"
)

func setupHostConfigHome(t *testing.T) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
}

func TestUpdateDesiredFromMsgKeepsProviderFieldsIsolated(t *testing.T) {
	setupHostConfigHome(t)
	h := &Host{}
	h.updateDesiredFromMsg(map[string]any{
		"type":           "session.config",
		"localSessionId": "s-1",
		"providerId":     "provider-a",
		"modelId":        "model-a",
		"modeId":         "plan",
		"optionValues":   map[string]any{"thought": "high"},
	})
	entry := h.sessionConfigEntry("s-1")
	if entry == nil || entry.ProviderID != "provider-a" || entry.ModelID != "model-a" || entry.ModeID != "plan" || entry.OptionValues["thought"] != "high" {
		t.Fatalf("unexpected initial desired config: %#v", entry)
	}

	h.updateDesiredFromMsg(map[string]any{
		"type":           "session.config",
		"localSessionId": "s-1",
		"providerId":     "provider-b",
	})
	entry = h.sessionConfigEntry("s-1")
	if entry == nil || entry.ProviderID != "provider-b" || entry.ModelID != "" || entry.ModeID != "" || len(entry.OptionValues) != 0 || entry.ACPID != "" {
		t.Fatalf("provider switch leaked old Agent fields: %#v", entry)
	}

	h.updateDesiredFromMsg(map[string]any{
		"type":           "session.config",
		"localSessionId": "s-1",
		"providerId":     "provider-b",
		"modelId":        "model-b",
		"optionValues":   map[string]any{"thought": "low"},
	})
	h.updateDesiredFromMsg(map[string]any{
		"type":           "session.config",
		"localSessionId": "s-1",
		"providerId":     "provider-b",
		"modelId":        "model-b",
		"optionValues":   map[string]any{},
	})
	entry = h.sessionConfigEntry("s-1")
	if entry == nil || entry.ModelID != "model-b" || len(entry.OptionValues) != 0 {
		t.Fatalf("empty optionValues must clear the previous options: %#v", entry)
	}
	h.updateDesiredFromMsg(map[string]any{
		"type":           "session.config",
		"localSessionId": "s-1",
		"providerId":     "provider-b",
		"modelId":        "auto",
	})
	entry = h.sessionConfigEntry("s-1")
	if entry == nil || entry.ModelID != "" {
		t.Fatalf("auto model must clear the desired model: %#v", entry)
	}
}

func TestSessionConfigSwitchAppliesNextTurnAndKeepsContextFields(t *testing.T) {
	setupHostConfigHome(t)
	const agentA = "test-switch-agent-a"
	const agentB = "test-switch-agent-b"
	detect.RememberResolved(detect.ResolvedAgent{Profile: detect.AgentProfile{ID: agentA, Name: "Agent A"}, Command: os.Args[0]})
	detect.RememberResolved(detect.ResolvedAgent{Profile: detect.AgentProfile{ID: agentB, Name: "Agent B"}, Command: os.Args[0]})
	h := &Host{}

	res := h.handleSessionConfigCommand(sessionctl.Command{
		ID:     "cmd-1",
		Action: "switch",
		Args:   map[string]any{"id": "s-1", "agent": agentA, "model": "model-a", "effort": "high"},
	})
	if !res.OK {
		t.Fatalf("switch failed: %#v", res)
	}
	entry := h.sessionConfigEntry("s-1")
	if entry == nil || entry.ProviderID != agentA || entry.ModelID != "model-a" || entry.OptionValues["thought_level"] != "high" {
		t.Fatalf("unexpected switched config: %#v", entry)
	}
	firstRevision := entry.Revision

	res = h.handleSessionConfigCommand(sessionctl.Command{
		ID:     "cmd-2",
		Action: "switch",
		Args:   map[string]any{"id": "s-1", "agent": agentB},
	})
	if !res.OK {
		t.Fatalf("second switch failed: %#v", res)
	}
	entry = h.sessionConfigEntry("s-1")
	if entry == nil || entry.ProviderID != agentB || entry.ModelID != "" || len(entry.OptionValues) != 0 || !strings.EqualFold(entry.ModeID, "") {
		t.Fatalf("provider switch must clear old model/mode/options: %#v", entry)
	}
	if entry.Revision <= firstRevision {
		t.Fatalf("revision did not advance: %#v", entry)
	}

	res = h.handleSessionConfigCommand(sessionctl.Command{
		ID:     "cmd-3",
		Action: "config",
		Args:   map[string]any{"id": "s-1"},
	})
	if !res.OK {
		t.Fatalf("config failed: %#v", res)
	}
	data, ok := res.Data.(map[string]any)
	if !ok {
		t.Fatalf("unexpected data: %#v", res.Data)
	}
	cfg, _ := data["config"].(map[string]any)
	if cfg["providerId"] != agentB {
		t.Fatalf("config did not report new provider: %#v", data)
	}
	preamble := h.sessionConfigPromptPreamble("s-1")
	for _, want := range []string{"Current session id: `s-1`", "sessions config s-1", "sessions switch s-1", agentB} {
		if !strings.Contains(preamble, want) {
			t.Fatalf("preamble missing %q:\n%s", want, preamble)
		}
	}
	for _, unwanted := range []string{"Permission values", "--permission", "Permission:"} {
		if strings.Contains(preamble, unwanted) {
			t.Fatalf("preamble should not expose legacy permission %q:\n%s", unwanted, preamble)
		}
	}
}

func TestSessionConfigSwitchSupportsModePermissionAndAvailableModes(t *testing.T) {
	setupHostConfigHome(t)
	const agentID = "test-switch-agent-modes"
	detect.RememberResolved(detect.ResolvedAgent{Profile: detect.AgentProfile{ID: agentID, Name: "Agent Modes"}, Command: os.Args[0]})
	h := &Host{}
	h.updateDesiredFromMsg(map[string]any{
		"type":           "session.config",
		"localSessionId": "s-modes",
		"providerId":     agentID,
		"modelId":        "model-a",
		"availableModes": []any{"plan", "build"},
	})
	res := h.handleSessionConfigCommand(sessionctl.Command{
		ID:     "cmd-modes",
		Action: "switch",
		Args:   map[string]any{"id": "s-modes", "mode": "build", "permission": "auto"},
	})
	if !res.OK {
		t.Fatalf("mode/permission switch failed: %#v", res)
	}
	entry := h.sessionConfigEntry("s-modes")
	if entry == nil || entry.ModeID != "build" || entry.Policy != "auto" {
		t.Fatalf("mode/permission not persisted: %#v", entry)
	}
	data, _ := res.Data.(map[string]any)
	if data["effective"] != "next_turn" {
		t.Fatalf("switch must be next-turn effective: %#v", data)
	}
	cfg, _ := data["config"].(map[string]any)
	if cfg["modeId"] != "build" || cfg["policy"] != "auto" {
		t.Fatalf("switch response missing config fields: %#v", data)
	}
	res = h.handleSessionConfigCommand(sessionctl.Command{ID: "cmd-config-modes", Action: "config", Args: map[string]any{"id": "s-modes"}})
	if !res.OK {
		t.Fatalf("config failed: %#v", res)
	}
	data, _ = res.Data.(map[string]any)
	cfg, _ = data["config"].(map[string]any)
	if cfg["modeId"] != "build" || cfg["policy"] != "auto" || len(cfg["availableModes"].([]string)) != 2 {
		t.Fatalf("config response missing modes/permission: %#v", data)
	}
	perms, _ := data["availablePermissions"].([]string)
	if len(perms) != 4 {
		t.Fatalf("config response missing availablePermissions: %#v", data)
	}
	preamble := h.sessionConfigPromptPreamble("s-modes")
	for _, want := range []string{"Mode: `build`", "Available modes: `plan`, `build`"} {
		if !strings.Contains(preamble, want) {
			t.Fatalf("preamble missing %q:\n%s", want, preamble)
		}
	}
	for _, unwanted := range []string{"Permission: `auto`", "Permission values", "--permission"} {
		if strings.Contains(preamble, unwanted) {
			t.Fatalf("preamble should not expose legacy permission %q:\n%s", unwanted, preamble)
		}
	}
	bad := h.handleSessionConfigCommand(sessionctl.Command{ID: "cmd-bad", Action: "switch", Args: map[string]any{"id": "s-modes", "permission": "always"}})
	if bad.OK {
		t.Fatalf("invalid permission must fail: %#v", bad)
	}
}
