package connectors

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func installStubLarkCLI(t *testing.T) (logPath string, binDir string) {
	t.Helper()
	binDir = t.TempDir()
	logPath = filepath.Join(binDir, "lark-cli.log")
	script := `#!/bin/sh
printf '%s\n' "$*" >> "$STUB_LARK_LOG"
case "$*" in
  *"+chat-create"*)
    printf '%s\n' '{"code":0,"data":{"chat_id":"oc_123"}}'
    ;;
  *"+chat-members-list"*)
    printf '%s\n' '{"code":0,"users":[{"member_id":"ou_owner","name":"Owner"}],"bots":[{"member_id":"bot_1","name":"OpenSider"}]}'
    ;;
  *"/open-apis/bot/v3/info"*)
    printf '%s\n' '{"code":0,"bot":{"open_id":"ou_bot","app_name":"OpenSider"}}'
    ;;
  *"+messages-send"*)
    printf '%s\n' '{"code":0,"data":{"message_id":"om_card_1"}}'
    ;;
  *)
    printf '%s\n' '{"code":0}'
    ;;
esac
`
	path := filepath.Join(binDir, "lark-cli")
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STUB_LARK_LOG", logPath)
	oldPath := os.Getenv("PATH")
	t.Setenv("PATH", binDir+string(os.PathListSeparator)+oldPath)
	return logPath, binDir
}

func TestShouldRespondGroupRules(t *testing.T) {
	single := &FeishuBinding{MemberCount: 1}
	if !shouldRespondGroup(single, false, false) {
		t.Fatal("single-user group should respond without @")
	}
	if !shouldRespondGroup(single, false, true) {
		t.Fatal("single-user group should respond to @all")
	}
	multi := &FeishuBinding{MemberCount: 2}
	if shouldRespondGroup(multi, false, false) {
		t.Fatal("multi-user group must not respond without @")
	}
	if !shouldRespondGroup(multi, true, false) {
		t.Fatal("multi-user group should respond to explicit @bot")
	}
	if shouldRespondGroup(multi, false, true) {
		t.Fatal("multi-user group must ignore @all by default")
	}
	multi.RespondToAll = true
	if !shouldRespondGroup(multi, false, true) {
		t.Fatal("multi-user group should respect respondToAll opt-in")
	}
}

func TestDryRunDecisionError(t *testing.T) {
	ready := `{"ok":true,"dry_run":true,"data":{"decision":{"status":"ready","preconditions":[{"name":"scopes_granted","status":"ok"}]}}}`
	if got := dryRunDecisionError(ready); got != "" {
		t.Fatalf("expected ready, got %q", got)
	}
	blocked := `{"ok":true,"dry_run":true,"data":{"decision":{"status":"blocked","preconditions":[{"name":"scopes_granted","status":"blocked","detail":"missing scopes"}]}}}`
	if got := dryRunDecisionError(blocked); !strings.Contains(got, "scopes_granted") || !strings.Contains(got, "missing scopes") {
		t.Fatalf("unexpected blocked detail: %q", got)
	}
	unknown := `{"ok":true,"dry_run":true,"data":{"decision":{"status":"unknown","preconditions":[]}}}`
	if got := dryRunDecisionError(unknown); !strings.Contains(got, "unknown") {
		t.Fatalf("unexpected unknown detail: %q", got)
	}
}

func TestDaemonCreateGroupAndInteractionCallback(t *testing.T) {
	setupTestHome(t)
	logPath, _ := installStubLarkCLI(t)
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{OwnerOpenID: "ou_owner", OwnerName: "Owner", Bindings: map[string]*FeishuBinding{}}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	result, err := d.createGroup(context.Background(), "session-1", "Project chat", "/tmp", "copilot", "auto", "", "", "session")
	if err != nil {
		t.Fatal(err)
	}
	if result["chatId"] != "oc_123" {
		t.Fatalf("unexpected result: %#v", result)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	binding := BindingBySession(state, "session-1")
	if binding == nil || binding.ChatID != "oc_123" || binding.MemberCount != 1 {
		t.Fatalf("unexpected binding: %#v", binding)
	}
	events, err := ReadJournal("session-1")
	if err != nil || len(events) < 2 {
		t.Fatalf("expected binding + welcome journal events, got %#v err=%v", events, err)
	}
	rawLog, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(rawLog), "--profile opensider-test im +chat-create") {
		t.Fatalf("profile was not passed to lark-cli: %s", rawLog)
	}

	// Interaction: permission card -> user clicks allow -> ACP response shape.
	hook := d.makeInteractionHook("opensider-test", "oc_123", "", "session-1", map[string]bool{"ou_owner": true})
	type hookResult struct {
		value any
		err   error
	}
	done := make(chan hookResult, 1)
	go func() {
		value, err := hook(context.Background(), "permission", map[string]any{
			"toolCall": map[string]any{"title": "Run command"},
			"options": []any{
				map[string]any{"optionId": "allow-once", "name": "Allow once", "kind": "allow_once"},
				map[string]any{"optionId": "reject-once", "name": "Reject", "kind": "reject_once"},
			},
		})
		done <- hookResult{value: value, err: err}
	}()
	var pending *pendingInteraction
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		d.pendingMu.Lock()
		for _, item := range d.pending {
			pending = item
		}
		d.pendingMu.Unlock()
		if pending != nil && pending.MessageID != "" {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if pending == nil || pending.MessageID == "" {
		t.Fatal("interaction card was not registered")
	}
	actionValue, _ := json.Marshal(map[string]any{
		"interaction_id": pending.ID,
		"v":              1,
		"kind":           "permission",
		"action":         "select",
		"option_id":      "allow-once",
	})
	d.handleCardActionEvent(map[string]any{
		"event_id": "evt-card-1", "message_id": pending.MessageID, "chat_id": "oc_123",
		"operator_id": "ou_owner", "token": "card-update-token", "action_tag": "button",
		"action_value": string(actionValue),
	})
	select {
	case got := <-done:
		if got.err != nil {
			t.Fatal(got.err)
		}
		response, _ := got.value.(map[string]any)
		outcome, _ := response["outcome"].(map[string]any)
		if outcome["outcome"] != "selected" || outcome["optionId"] != "allow-once" {
			t.Fatalf("unexpected ACP response: %#v", got.value)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("interaction callback did not resolve the hook")
	}
}
