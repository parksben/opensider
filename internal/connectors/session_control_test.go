package connectors

import (
	"os"
	"strings"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/sessionctl"
)

func rememberTestAgent(id string) {
	detect.RememberResolved(detect.ResolvedAgent{
		Profile: detect.AgentProfile{ID: id, Name: id},
		Command: os.Args[0],
	})
}

func TestFeishuSessionConfigSwitchPersistsAndRestoresContext(t *testing.T) {
	setupTestHome(t)
	const oldAgent = "test-feishu-agent-old"
	const newAgent = "test-feishu-agent-new"
	rememberTestAgent(oldAgent)
	rememberTestAgent(newAgent)
	if err := AppendJournal(FeishuMainSessionID, JournalEvent{Type: "message", ID: "m-1", Role: "user", Text: "main context"}); err != nil {
		t.Fatal(err)
	}
	if err := AppendJournal("s-group", JournalEvent{Type: "message", ID: "m-2", Role: "user", Text: "group context"}); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{
		MainProviderID:         oldAgent,
		MainModelID:            "old-model",
		MainOptionValues:       map[string]string{"thought": "low"},
		MainACPSessionID:       "acp-main",
		MainACPSessionProvider: oldAgent,
		Bindings: map[string]*FeishuBinding{
			"oc_group": {
				ChatID:             "oc_group",
				Name:               "Group",
				SessionID:          "s-group",
				Origin:             "session",
				ProviderID:         oldAgent,
				ModelID:            "old-model",
				OptionValues:       map[string]string{"thought": "low"},
				ACPSessionID:       "acp-group",
				ACPSessionProvider: oldAgent,
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	for _, sessionID := range []string{FeishuMainSessionID, "s-group"} {
		res := d.handleFeishuSessionConfigCommand(sessionctl.Command{
			ID:     "cmd-" + sessionID,
			Action: "switch",
			Args:   map[string]any{"id": sessionID, "agent": newAgent, "model": "new-model", "effort": "high"},
		})
		if !res.OK {
			t.Fatalf("switch %s failed: %#v", sessionID, res)
		}
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if state.MainProviderID != newAgent || state.MainModelID != "new-model" || state.MainACPSessionID != "" || !state.MainNeedsContext || state.MainOptionValues["thought_level"] != "high" || state.MainConfigRevision == 0 {
		t.Fatalf("unexpected main config: %#v", state)
	}
	binding := BindingBySession(state, "s-group")
	if binding == nil || binding.ProviderID != newAgent || binding.ModelID != "new-model" || binding.ACPSessionID != "" || !binding.NeedsContext || binding.OptionValues["thought_level"] != "high" || binding.ConfigRevision == 0 {
		t.Fatalf("unexpected group config: %#v", binding)
	}
}

func TestPanelSessionConfigSyncClearsOldModelAndMarksContext(t *testing.T) {
	setupTestHome(t)
	if err := AppendJournal("s-group", JournalEvent{Type: "message", ID: "m-1", Role: "user", Text: "prior group context"}); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{
		Bindings: map[string]*FeishuBinding{
			"oc_group": {
				ChatID:             "oc_group",
				Name:               "Group",
				SessionID:          "s-group",
				Origin:             "session",
				ProviderID:         "old-agent",
				ModelID:            "old-model",
				OptionValues:       map[string]string{"thought": "low"},
				ACPSessionID:       "acp-group",
				ACPSessionProvider: "old-agent",
				ConfigRevision:     2,
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	res, err := d.syncSessionConfigFromPanel("s-group", "new-agent", "", map[string]string{}, "", "", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if saved, _ := res["saved"].(bool); !saved {
		t.Fatalf("expected saved config, got %#v", res)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	binding := BindingBySession(state, "s-group")
	if binding == nil || binding.ProviderID != "new-agent" || binding.ModelID != "" || len(binding.OptionValues) != 0 || binding.ACPSessionID != "" || !binding.NeedsContext || binding.ConfigRevision <= 2 {
		t.Fatalf("unexpected binding after panel sync: %#v", binding)
	}
}

func TestSyncMainConfigClearsOldModelOnProviderSwitch(t *testing.T) {
	setupTestHome(t)
	if err := AppendJournal(FeishuMainSessionID, JournalEvent{Type: "message", ID: "m-main", Role: "user", Text: "main context"}); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{
		MainProviderID:         "old-agent",
		MainModelID:            "old-model",
		MainOptionValues:       map[string]string{"thought": "low"},
		MainACPSessionID:       "acp-main",
		MainACPSessionProvider: "old-agent",
		Bindings:               map[string]*FeishuBinding{},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	state, err := d.syncMainConfig("", "", "new-agent", "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if state.MainProviderID != "new-agent" || state.MainModelID != "" || len(state.MainOptionValues) != 0 || state.MainACPSessionID != "" || !state.MainNeedsContext {
		t.Fatalf("unexpected main state: %#v", state)
	}
}

func TestDaemonSessionControlRootHandlesFeishuSwitchWithoutPanel(t *testing.T) {
	setupTestHome(t)
	const agentID = "test-feishu-background-agent"
	rememberTestAgent(agentID)
	if err := SaveFeishuState(&FeishuState{
		MainProviderID: "old-agent",
		MainModelID:    "old-model",
		Bindings:       map[string]*FeishuBinding{},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	d.sessionControlRoot = t.TempDir()
	cmd := sessionctl.Command{
		ID:     "bg-1",
		Action: "switch",
		Root:   d.sessionControlRoot,
		Args:   map[string]any{"id": FeishuMainSessionID, "agent": agentID, "model": "new-model"},
	}
	d.handleSessionControlCommand(cmd)
	res, err := sessionctl.WaitResultAt(d.sessionControlRoot, cmd.ID, 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if !res.OK {
		t.Fatalf("daemon background switch failed: %#v", res)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if state.MainProviderID != agentID || state.MainModelID != "new-model" {
		t.Fatalf("daemon did not persist background config: %#v", state.MainProviderID+"/"+state.MainModelID)
	}
}

func TestFeishuSessionConfigSwitchSupportsModePermissionAndPanelOnly(t *testing.T) {
	setupTestHome(t)
	if err := SaveFeishuState(&FeishuState{
		Bindings: map[string]*FeishuBinding{
			"oc_group": {
				ChatID:         "oc_group",
				Name:           "Group",
				SessionID:      "s-group",
				Origin:         "session",
				ProviderID:     "agent-a",
				ModelID:        "model-a",
				ModeID:         "plan",
				Policy:         "ask",
				AvailableModes: []string{"plan", "build"},
				ConfigRevision: 3,
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()

	bad := d.handleFeishuSessionConfigCommand(sessionctl.Command{ID: "bad-permission", Action: "switch", Args: map[string]any{"id": "s-group", "permission": "always"}})
	if bad.OK {
		t.Fatalf("invalid permission must fail: %#v", bad)
	}
	bad = d.handleFeishuSessionConfigCommand(sessionctl.Command{ID: "bad-mode", Action: "switch", Args: map[string]any{"id": "s-group", "mode": "missing"}})
	if bad.OK {
		t.Fatalf("unknown mode must fail: %#v", bad)
	}

	res := d.handleFeishuSessionConfigCommand(sessionctl.Command{
		ID:     "switch-group",
		Action: "switch",
		Args:   map[string]any{"id": "s-group", "mode": "build", "permission": "auto"},
	})
	if !res.OK {
		t.Fatalf("mode/permission switch failed: %#v", res)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	binding := BindingBySession(state, "s-group")
	if binding == nil || binding.ModeID != "build" || binding.Policy != "auto" || binding.ConfigRevision <= 3 {
		t.Fatalf("unexpected binding after mode/permission switch: %#v", binding)
	}
	cfgRes := d.handleFeishuSessionConfigCommand(sessionctl.Command{ID: "cfg-group", Action: "config", Args: map[string]any{"id": "s-group"}})
	if !cfgRes.OK {
		t.Fatalf("config failed: %#v", cfgRes)
	}
	data, _ := cfgRes.Data.(map[string]any)
	cfg, _ := data["config"].(map[string]any)
	if cfg["modeId"] != "build" || cfg["policy"] != "auto" || len(cfg["availableModes"].([]string)) != 2 {
		t.Fatalf("config missing execution fields: %#v", data)
	}
	perms, _ := data["availablePermissions"].([]string)
	if len(perms) != 4 {
		t.Fatalf("config missing availablePermissions: %#v", data)
	}

	panel := d.handleFeishuSessionConfigCommand(sessionctl.Command{ID: "cfg-panel", Action: "config", Args: map[string]any{"id": "s-panel"}})
	if !panel.OK {
		t.Fatalf("panel-only config must work without a binding: %#v", panel)
	}
	panelSwitch := d.handleFeishuSessionConfigCommand(sessionctl.Command{
		ID:     "switch-panel",
		Action: "switch",
		Args:   map[string]any{"id": "s-panel", "mode": "build", "permission": "unattended"},
	})
	if !panelSwitch.OK {
		t.Fatalf("panel-only switch failed: %#v", panelSwitch)
	}
	state, err = LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	panelCfg := state.PanelConfigs["s-panel"]
	if panelCfg == nil || panelCfg.ModeID != "build" || panelCfg.Policy != "unattended" {
		t.Fatalf("panel config not persisted: %#v", state.PanelConfigs)
	}
}

func TestQueuedTaskAdoptsSwitchedExecutionConfig(t *testing.T) {
	d := NewDaemon()
	task := &chatTask{SessionID: "s-1", ModeID: "plan", Policy: "ask"}
	d.queues[d.resolveConversationKey("s-1")] = &chatQueue{items: []*chatTask{task}}
	d.applyQueuedSessionConfig("s-1", "", "", nil, "build", "workspace", []string{"plan", "build"})
	if task.ModeID != "build" || task.Policy != "workspace" || len(task.AvailableModes) != 2 {
		t.Fatalf("queued task did not adopt desired execution config: %#v", task)
	}
}

func TestResolveCommandSessionUsesDaemonToolTrail(t *testing.T) {
	d := NewDaemon()
	d.noteCommandToolCall("s-1", map[string]any{
		"sessionUpdate": "tool_call",
		"title":         "bash",
		"rawInput":      map[string]any{"command": "cat > browser/commands/cmd-42.json <<EOF"},
	})
	if got := d.resolveCommandSession("cmd-42"); got != "s-1" {
		t.Fatalf("command attribution = %q, want s-1", got)
	}
	if got := d.resolveCommandSession("unknown-command"); got != "s-1" {
		t.Fatalf("browser/commands fallback attribution = %q, want s-1", got)
	}
}

func TestSessionConfigSkillExposesModeAndPermissionTools(t *testing.T) {
	skill := SessionConfigSkill("/tmp/opensider", "s-1", "opencode", "model-a", "plan", "ask", []string{"plan", "build"}, map[string]string{"effort": "max"}, true)
	for _, want := range []string{"--mode <mode-id>", "--permission <ask|workspace|auto|unattended>", "Available modes: plan, build", "Permission values", "plan"} {
		if !strings.Contains(skill, want) {
			t.Fatalf("SessionConfigSkill missing %q:\n%s", want, skill)
		}
	}
}

func TestSessionConfigSkillOmitsLegacyPermissionForPanelSessions(t *testing.T) {
	skill := SessionConfigSkill("/tmp/opensider", "s-1", "opencode", "model-a", "plan", "auto", []string{"plan", "build"}, nil, false)
	for _, unwanted := range []string{"--permission", "Permission values", "Permission:"} {
		if strings.Contains(skill, unwanted) {
			t.Fatalf("panel SessionConfigSkill should not expose %q:\n%s", unwanted, skill)
		}
	}
	for _, want := range []string{"--mode <mode-id>", "Available modes: plan, build"} {
		if !strings.Contains(skill, want) {
			t.Fatalf("panel SessionConfigSkill missing %q:\n%s", want, skill)
		}
	}
}

func TestSessionControlForwardFailsFastWithoutHostHeartbeat(t *testing.T) {
	setupTestHome(t)
	d := NewDaemon()
	d.sessionControlRoot = t.TempDir()
	cmd := sessionctl.Command{
		ID:     "list-no-host",
		Action: "list",
		Root:   d.sessionControlRoot,
	}
	started := time.Now()
	d.handleSessionControlCommand(cmd)
	res, err := sessionctl.WaitResultAt(d.sessionControlRoot, cmd.ID, 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if res.OK || !strings.Contains(res.Error, "Host is not running") {
		t.Fatalf("expected fast host-missing error, got %#v", res)
	}
	if elapsed := time.Since(started); elapsed > 2*time.Second {
		t.Fatalf("host-missing failure was not fast: %s", elapsed)
	}
}
