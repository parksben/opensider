package connectors

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/agentrun"
	"github.com/parksben/opensider/internal/paths"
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
  *"+chat-list"*)
    if [ -n "$STUB_LARK_CHATS" ]; then
      printf '%s\n' "$STUB_LARK_CHATS"
    else
      printf '%s\n' '{"code":0,"data":{"chats":[]}}'
    fi
    ;;
  *"+chat-members-list"*)
    if [ -n "$STUB_LARK_MEMBERS" ]; then
      printf '%s\n' "$STUB_LARK_MEMBERS"
    else
      printf '%s\n' '{"code":0,"users":[{"member_id":"ou_owner","name":"Owner"}],"bots":[{"member_id":"bot_1","name":"OpenSider"}]}'
    fi
    ;;
  *"api GET /open-apis/im/v1/chats/"*)
    if [ -n "$STUB_LARK_CHAT_INFO" ]; then
      printf '%s\n' "$STUB_LARK_CHAT_INFO"
    else
      printf '%s\n' '{"code":0,"data":{"chat_mode":"group"}}'
    fi
    ;;
  *"/open-apis/bot/v3/info"*)
    printf '%s\n' '{"code":0,"bot":{"open_id":"ou_bot","app_name":"OpenSider"}}'
    ;;
  *"api DELETE /open-apis/im/v1/chats/"*)
    if [ -n "$STUB_LARK_FAIL_DELETE" ]; then
      printf '%s\n' '{"code":230002,"msg":"chat not found"}'
      exit 1
    fi
    printf '%s\n' '{"code":0,"msg":"success"}'
    ;;
  *"+messages-reply"*)
    if [ -n "$STUB_LARK_FAIL_REPLY" ]; then
      printf '%s\n' '{"code":1,"msg":"reply failed"}'
      exit 1
    fi
    printf '%s\n' '{"code":0,"data":{"message_id":"om_reply_1"}}'
    ;;
  *"+messages-send"*)
    printf '%s\n' '{"code":0,"data":{"message_id":"om_card_1"}}'
    ;;
  *"im reactions create"*)
    printf '%s\n' '{"code":0,"data":{"reaction_id":"reaction_1"}}'
    ;;
  *"im reactions delete"*)
    printf '%s\n' '{"code":0}'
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
	// The binary search order checks the OpenSider runtime bin dir before PATH, so the stub
	// has to live there as well (a globally installed lark-cli would shadow the PATH entry).
	runtimeBin := filepath.Join(paths.SidebarHome(), "runtime", "bin")
	if err := os.MkdirAll(runtimeBin, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(runtimeBin, "lark-cli"), []byte(script), 0o755); err != nil {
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
	unknown := &FeishuBinding{}
	if shouldRespondGroup(unknown, false, false) {
		t.Fatal("unknown member count must not auto-respond without @")
	}
	if !shouldRespondGroup(unknown, true, false) {
		t.Fatal("unknown member count should still respond to explicit @bot")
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

func TestFeishuGroupPromptContext(t *testing.T) {
	group := &chatTask{Kind: "group", ChatID: "oc_123", ChatName: "Project chat"}
	ctx := feishuGroupPromptContext(group, nil)
	for _, want := range []string{
		"[Current Feishu group chat]",
		"chat_id: `oc_123`",
		"chat_name: Project chat",
		`"这个群"`,
		"do not list unrelated groups",
	} {
		if !strings.Contains(ctx, want) {
			t.Fatalf("group prompt context missing %q:\n%s", want, ctx)
		}
	}
	if got := feishuGroupPromptContext(&chatTask{Kind: "main", ChatID: "oc_123"}, nil); got != "" {
		t.Fatalf("main task should not include group context: %q", got)
	}
	if got := feishuGroupPromptContext(&chatTask{Kind: "group"}, nil); got != "" {
		t.Fatalf("empty chat id should not include group context: %q", got)
	}
	fallback := feishuGroupPromptContext(&chatTask{Kind: "group", ChatID: "oc_123"}, &FeishuBinding{Name: "Fallback group"})
	if !strings.Contains(fallback, "chat_name: Fallback group") {
		t.Fatalf("expected binding name fallback: %s", fallback)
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
	if binding == nil || binding.ChatID != "oc_123" || binding.MemberCount != 1 || !binding.CanDissolve {
		t.Fatalf("unexpected binding: %#v", binding)
	}
	events, err := ReadJournal("session-1")
	if err != nil || len(events) == 0 {
		t.Fatalf("expected binding journal event, got %#v err=%v", events, err)
	}
	for _, event := range events {
		if strings.HasPrefix(event.ID, "welcome-") {
			t.Fatalf("group welcome must not be journaled, got %#v", event)
		}
	}
	rawLog, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(rawLog), "--profile opensider-test im +chat-create") {
		t.Fatalf("profile was not passed to lark-cli: %s", rawLog)
	}
	for _, want := range []string{"--users ou_owner", "--set-bot-manager", "chat.managers add_managers", "--chat-id oc_123", `{"manager_ids":["ou_owner"]}`} {
		if !strings.Contains(string(rawLog), want) {
			t.Fatalf("expected %q in lark-cli invocation: %s", want, rawLog)
		}
	}
	if strings.Contains(string(rawLog), "--owner ") {
		t.Fatalf("creating bot must stay group owner: %s", rawLog)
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

func TestDaemonSyncGroupsDiscoversAllBotChats(t *testing.T) {
	setupTestHome(t)
	installStubLarkCLI(t)
	t.Setenv("STUB_LARK_CHATS", `{"code":0,"data":{"chats":[
		{"chat_id":"oc_session","name":"Session group","owner_id":"ou_owner","chat_mode":"group"},
		{"chat_id":"oc_bot","name":"Bot owned","owner_id":"ou_bot","chat_mode":"group"},
		{"chat_id":"oc_external","name":"User owned","owner_id":"ou_owner","chat_mode":"group"}
	]}}`)
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		OwnerName:   "Owner",
		Bindings: map[string]*FeishuBinding{
			"oc_session": {ChatID: "oc_session", Name: "Old session", SessionID: "session-1", Origin: "session"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	if _, err := d.syncGroups(context.Background(), "opensider-test", true); err != nil {
		t.Fatal(err)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	sessionBinding := BindingByChat(state, "oc_session")
	if sessionBinding == nil || sessionBinding.Name != "Session group" || !sessionBinding.CanDissolve || sessionBinding.SessionID != "session-1" {
		t.Fatalf("unexpected session binding: %#v", sessionBinding)
	}
	botOwned := BindingByChat(state, "oc_bot")
	if botOwned == nil || botOwned.Origin != "external" || !botOwned.CanDissolve || botOwned.SessionID != "feishu-group-oc_bot" {
		t.Fatalf("unexpected bot-owned binding: %#v", botOwned)
	}
	external := BindingByChat(state, "oc_external")
	if external == nil || external.Origin != "external" || external.CanDissolve || external.SessionID != "feishu-group-oc_external" {
		t.Fatalf("unexpected external binding: %#v", external)
	}
	payload, _ := json.Marshal(map[string]any{"chatId": "oc_external", "value": true})
	resp := d.handleIPC(IPCMessage{Event: "feishu.respondToAll", Payload: payload})
	if resp.Error != "" {
		t.Fatalf("respondToAll failed: %s", resp.Error)
	}
	state, err = LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if binding := BindingByChat(state, "oc_external"); binding == nil || !binding.RespondToAll || binding.CanDissolve {
		t.Fatalf("external binding config update failed: %#v", binding)
	}
}

func TestDaemonEnsureExternalBindingAndSenderName(t *testing.T) {
	setupTestHome(t)
	installStubLarkCLI(t)
	t.Setenv("STUB_LARK_CHAT_INFO", `{"code":0,"data":{"chat_id":"oc_ext","name":"External Group","chat_mode":"group","owner_id":"ou_owner"}}`)
	t.Setenv("STUB_LARK_MEMBERS", `{"code":0,"users":[{"member_id":"ou_owner","name":"Owner"},{"member_id":"ou_other","name":"Other User"}],"bots":[{"member_id":"bot_1","name":"OpenSider"}]}`)
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		OwnerName:   "Owner",
		Bindings:    map[string]*FeishuBinding{},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	binding, err := d.ensureExternalBinding("opensider-test", state, "oc_ext", BotIdentity{OpenID: "ou_bot", Name: "OpenSider"})
	if err != nil {
		t.Fatal(err)
	}
	if binding.Origin != "external" || binding.SessionID != "feishu-group-oc_ext" || binding.Name != "External Group" || binding.CanDissolve {
		t.Fatalf("unexpected external binding: %#v", binding)
	}
	if binding.HumanNames["ou_other"] != "Other User" {
		t.Fatalf("expected human names to be populated: %#v", binding.HumanNames)
	}
	persisted, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if saved := BindingByChat(persisted, "oc_ext"); saved == nil || saved.Name != "External Group" {
		t.Fatalf("external binding was not persisted: %#v", saved)
	}
	binding.HumanNames = nil
	if got := d.externalGroupSenderName(state, binding, "opensider-test", "ou_other", "ou_owner", "Owner"); got != "Other User" {
		t.Fatalf("expected sender name from refreshed members, got %q", got)
	}
	if got := d.externalGroupSenderName(state, binding, "opensider-test", "ou_stranger", "ou_owner", "Owner"); got != "ou_stranger" {
		t.Fatalf("expected sender id fallback, got %q", got)
	}
}

func TestSyncGroupsRepairsExternalBindingFromSessionJournal(t *testing.T) {
	setupTestHome(t)
	installStubLarkCLI(t)
	t.Setenv("STUB_LARK_CHATS", `{"code":0,"data":{"chats":[
		{"chat_id":"oc_linked","name":"Linked group","owner_id":"ou_owner","chat_mode":"group"}
	]}}`)
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		OwnerName:   "Owner",
		Bindings: map[string]*FeishuBinding{
			"oc_linked": {
				ChatID:    "oc_linked",
				Name:      "Linked group",
				SessionID: feishuGroupSessionID("oc_linked"),
				Origin:    "external",
				CreatedAt: now,
			},
			"oc_new": {
				ChatID:    "oc_new",
				Name:      "New group",
				SessionID: "session-new",
				Origin:    "session",
				CreatedAt: now,
			},
			"oc_old": {
				ChatID:    "oc_old",
				Name:      "Old group",
				SessionID: "session-old",
				Origin:    "session",
				CreatedAt: now - int64(10*time.Minute/time.Millisecond),
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if err := AppendJournal("session-linked", JournalEvent{
		Type: "binding", SessionID: "session-linked", ChatID: "oc_linked",
		ProviderID: "opencode", ACPSessionID: "ses_linked", ACPSessionProvider: "opencode",
		CreatedAt: time.Now().Format(time.RFC3339),
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	if _, err := d.syncGroups(context.Background(), "opensider-test", false); err != nil {
		t.Fatal(err)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	repair := BindingByChat(state, "oc_linked")
	if repair == nil || repair.SessionID != "session-linked" || repair.Origin != "session" || !repair.CanDissolve {
		t.Fatalf("external binding was not repaired from journal: %#v", repair)
	}
	if repair.ProviderID != "opencode" || repair.ACPSessionID != "ses_linked" {
		t.Fatalf("repaired binding lost journal session metadata: %#v", repair)
	}
	if BindingByChat(state, "oc_new") == nil {
		t.Fatal("fresh binding must survive a temporary ChatList omission")
	}
	if BindingByChat(state, "oc_old") != nil {
		t.Fatal("stale binding missing from ChatList should be removed")
	}
}

func TestDaemonDissolveGroupRemovesBinding(t *testing.T) {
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
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		OwnerName:   "Owner",
		Bindings: map[string]*FeishuBinding{
			"oc_123": {ChatID: "oc_123", Name: "Project chat", SessionID: "session-1", Origin: "session"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	payload, _ := json.Marshal(map[string]string{"chatId": "oc_123", "sessionId": "session-1"})
	resp := d.handleIPC(IPCMessage{Event: "feishu.dissolve", Payload: payload})
	if resp.Error != "" {
		t.Fatalf("dissolve failed: %s", resp.Error)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if BindingByChat(state, "oc_123") != nil {
		t.Fatal("binding still exists after dissolve")
	}
	rawLog, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	want := "--profile opensider-test api DELETE /open-apis/im/v1/chats/oc_123 --as bot"
	if !strings.Contains(string(rawLog), want) {
		t.Fatalf("expected %q in lark-cli invocation: %s", want, rawLog)
	}
}

func TestDaemonDissolveGroupFailureKeepsBinding(t *testing.T) {
	setupTestHome(t)
	installStubLarkCLI(t)
	t.Setenv("STUB_LARK_FAIL_DELETE", "1")
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		OwnerName:   "Owner",
		Bindings: map[string]*FeishuBinding{
			"oc_123": {ChatID: "oc_123", Name: "Project chat", SessionID: "session-1", Origin: "session"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	payload, _ := json.Marshal(map[string]string{"chatId": "oc_123", "sessionId": "session-1"})
	resp := d.handleIPC(IPCMessage{Event: "feishu.dissolve", Payload: payload})
	if resp.Error == "" {
		t.Fatal("expected dissolve failure")
	}
	if !strings.Contains(resp.Error, "lark-cli api DELETE") {
		t.Fatalf("unexpected dissolve error: %s", resp.Error)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if BindingByChat(state, "oc_123") == nil {
		t.Fatal("binding must remain after failed dissolve")
	}
}

func TestMainChatReactionAddedOnReceipt(t *testing.T) {
	setupTestHome(t)
	logPath, binDir := installStubLarkCLI(t)
	t.Setenv("PATH", binDir)
	if err := os.MkdirAll(paths.SidebarHome(), 0o700); err != nil {
		t.Fatal(err)
	}
	allDisabled := `{"ids":["cursor","opencode","copilot","codebuddy","claude","codex","gemini","qwen","kimi","iflow","trae","qoder","hermes"]}`
	if err := os.WriteFile(filepath.Join(paths.SidebarHome(), "disabled-agents.json"), []byte(allDisabled), 0o600); err != nil {
		t.Fatal(err)
	}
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
	d.handleP2PMessage("opensider-test", map[string]any{}, "om_human_1", "oc_main", "ou_owner", "text", map[string]any{"text": "在吗"}, BotIdentity{OpenID: "ou_bot", Name: "OpenSider"})
	deadline := time.Now().Add(4 * time.Second)
	var logText string
	for time.Now().Before(deadline) {
		raw, err := os.ReadFile(logPath)
		if err == nil {
			logText = string(raw)
			if strings.Contains(logText, "im reactions create") && strings.Contains(logText, "im reactions delete") && strings.Contains(logText, "+messages-reply") {
				break
			}
		}
		time.Sleep(30 * time.Millisecond)
	}
	if !strings.Contains(logText, "im reactions create") {
		t.Fatalf("main chat message did not get an immediate reaction: %s", logText)
	}
	if !strings.Contains(logText, "OnIt") || !strings.Contains(logText, "om_human_1") {
		t.Fatalf("reaction did not target the message with OnIt: %s", logText)
	}
	if !strings.Contains(logText, "+messages-reply") || !strings.Contains(logText, "--message-id om_human_1") {
		t.Fatalf("main chat reply should quote the incoming message:\n%s", logText)
	}
	if createAt, sendAt, deleteAt := strings.Index(logText, "im reactions create"), strings.Index(logText, "+messages-reply"), strings.Index(logText, "im reactions delete"); createAt < 0 || sendAt < 0 || deleteAt < 0 || !(createAt < sendAt && sendAt < deleteAt) {
		t.Fatalf("unexpected reaction lifecycle order:\n%s", logText)
	}
	events, err := ReadJournal(FeishuMainSessionID)
	if err != nil {
		t.Fatal(err)
	}
	foundUser := false
	for _, event := range events {
		if event.Role == "user" && event.Text == "在吗" {
			foundUser = true
		}
	}
	if !foundUser {
		t.Fatalf("main chat user message was not journaled: %#v", events)
	}
}

func TestResolveAgentForChatSkipsDisabledAgents(t *testing.T) {
	home := setupTestHome(t)
	t.Setenv("PATH", t.TempDir())
	cursorPath := filepath.Join(home, ".local", "bin", "agent")
	opencodePath := filepath.Join(home, ".opencode", "bin", "opencode")
	for _, path := range []string{cursorPath, opencodePath} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	disabledPath := filepath.Join(paths.SidebarHome(), "disabled-agents.json")
	if err := os.MkdirAll(filepath.Dir(disabledPath), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(disabledPath, []byte(`{"ids":["cursor"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	agent, model, driver := d.resolveAgentForChat("", "stale-model")
	if agent == nil || agent.Profile.ID != "opencode" || model != "" || driver != "OpenCode" {
		t.Fatalf("expected enabled OpenCode fallback without stale model, got agent=%#v model=%q driver=%q", agent, model, driver)
	}
	agent, model, _ = d.resolveAgentForChat("cursor", "stale-model")
	if agent == nil || agent.Profile.ID != "opencode" || model != "" {
		t.Fatalf("disabled cursor must not be launched, got agent=%#v model=%q", agent, model)
	}
	agent, model, _ = d.resolveAgentForChat("opencode", "deepseek/test")
	if agent == nil || agent.Profile.ID != "opencode" || model != "deepseek/test" {
		t.Fatalf("explicit enabled provider/model should be honored, got agent=%#v model=%q", agent, model)
	}
}

func TestRewindJournalFromMessage(t *testing.T) {
	setupTestHome(t)
	for _, event := range []JournalEvent{
		{Type: "message", ID: "welcome-main", Role: "assistant", Text: "welcome"},
		{Type: "message", ID: "u1", Role: "user", Text: "hello"},
		{Type: "message", ID: "a1", Role: "assistant", Text: "hi"},
		{Type: "message", ID: "u2", Role: "user", Text: "second"},
		{Type: "message", ID: "a2", Role: "assistant", Text: "second reply"},
	} {
		if err := AppendJournal(FeishuMainSessionID, event); err != nil {
			t.Fatal(err)
		}
	}
	kept, err := RewindJournal(FeishuMainSessionID, "u2")
	if err != nil {
		t.Fatal(err)
	}
	if len(kept) != 3 || kept[0].ID != "welcome-main" || kept[2].ID != "a1" {
		t.Fatalf("unexpected kept events: %#v", kept)
	}
	events, err := ReadJournal(FeishuMainSessionID)
	if err != nil || len(events) != 3 {
		t.Fatalf("unexpected journal after rewind: %#v err=%v", events, err)
	}
	contextText := BuildJournalContext(events, "")
	if !strings.Contains(contextText, "User: hello") || !strings.Contains(contextText, "Assistant: hi") {
		t.Fatalf("missing retained context: %q", contextText)
	}
	if strings.Contains(contextText, "second") || strings.Contains(contextText, "welcome") {
		t.Fatalf("removed messages leaked into context: %q", contextText)
	}
	if _, err := RewindJournal(FeishuMainSessionID, "missing"); err == nil {
		t.Fatal("expected rewind for a missing message to fail")
	}
}

func TestRewindMainSessionResetsACPState(t *testing.T) {
	setupTestHome(t)
	if err := SaveFeishuState(&FeishuState{
		MainProviderID:         "opencode",
		MainACPSessionID:       "acp-1",
		MainACPSessionProvider: "opencode",
		Bindings:               map[string]*FeishuBinding{},
	}); err != nil {
		t.Fatal(err)
	}
	for _, event := range []JournalEvent{
		{Type: "message", ID: "u1", Role: "user", Text: "hello"},
		{Type: "message", ID: "a1", Role: "assistant", Text: "world"},
		{Type: "message", ID: "u2", Role: "user", Text: "second"},
	} {
		if err := AppendJournal(FeishuMainSessionID, event); err != nil {
			t.Fatal(err)
		}
	}
	d := NewDaemon()
	payload, err := d.rewindMainSession(FeishuMainSessionID, "u2")
	if err != nil {
		t.Fatal(err)
	}
	if payload["fromMessageId"] != "u2" || payload["mainNeedsContext"] != true {
		t.Fatalf("unexpected rewind payload: %#v", payload)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if state.MainACPSessionID != "" || state.MainACPSessionProvider != "" || !state.MainNeedsContext {
		t.Fatalf("ACP state was not reset for context rebuild: %#v", state)
	}
	events, err := ReadJournal(FeishuMainSessionID)
	if err != nil || len(events) != 2 || events[1].ID != "a1" {
		t.Fatalf("unexpected journal after main rewind: %#v err=%v", events, err)
	}
	if contextText := BuildJournalContext(events, "u2"); !strings.Contains(contextText, "hello") {
		t.Fatalf("expected retained history in context: %q", contextText)
	}
}

func TestCreateGroupReusesExistingBinding(t *testing.T) {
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
	first, err := d.createGroup(context.Background(), "session-reuse", "Original Name", "/tmp", "opencode", "auto", "", "", "session")
	if err != nil {
		t.Fatal(err)
	}
	second, err := d.createGroup(context.Background(), "session-reuse", "Renamed Session", "/tmp", "opencode", "auto", "", "", "session")
	if err != nil {
		t.Fatal(err)
	}
	if first["chatId"] != second["chatId"] || second["name"] != "Original Name" {
		t.Fatalf("existing group should be reused: first=%#v second=%#v", first, second)
	}
	rawLog, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(string(rawLog), "+chat-create") != 1 {
		t.Fatalf("expected exactly one group creation, log:\n%s", rawLog)
	}
}

func TestRewindMainSessionCancelsActiveTaskSilently(t *testing.T) {
	setupTestHome(t)
	for _, event := range []JournalEvent{
		{Type: "message", ID: "u1", Role: "user", Text: "hello"},
		{Type: "message", ID: "u2", Role: "user", Text: "second"},
	} {
		if err := AppendJournal(FeishuMainSessionID, event); err != nil {
			t.Fatal(err)
		}
	}
	d := NewDaemon()
	ctx, active := d.beginActiveTask(FeishuMainSessionID, d.ctx)
	go func() {
		<-ctx.Done()
		d.endActiveTask(FeishuMainSessionID, active)
	}()
	done := make(chan error, 1)
	go func() {
		_, err := d.rewindMainSession(FeishuMainSessionID, "u2")
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("rewind did not cancel and wait for the active task")
	}
	if ctx.Err() == nil {
		t.Fatal("active task context was not cancelled")
	}
	if !d.activeTaskSilent(active) {
		t.Fatal("rewind should mark the cancelled task silent")
	}
}

func TestFinishTaskQuotesFeishuMessagesOnly(t *testing.T) {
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
	if err := SaveFeishuState(&FeishuState{OwnerOpenID: "ou_owner", MainChatID: "oc_main", Bindings: map[string]*FeishuBinding{}}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	quoted := &chatTask{Kind: "main", SessionID: FeishuMainSessionID, MessageID: "om_user_1", ReplyToMessage: true, ReplyChatID: "oc_main", UserID: "ou_owner"}
	d.finishTask(quoted, "opensider-test", "quoted answer", agentrun.Result{})
	panel := &chatTask{Kind: "main", SessionID: FeishuMainSessionID, MessageID: "local-uuid", ReplyToMessage: false, ReplyChatID: "oc_main", UserID: "ou_owner"}
	d.finishTask(panel, "opensider-test", "panel answer", agentrun.Result{})
	raw, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	text := string(raw)
	if !strings.Contains(text, "+messages-reply") || !strings.Contains(text, "--message-id om_user_1") {
		t.Fatalf("expected quoted reply for Feishu message:\n%s", text)
	}
	if !strings.Contains(text, "+messages-send") || !strings.Contains(text, "panel answer") {
		t.Fatalf("expected normal send for panel prompt:\n%s", text)
	}
	if strings.Contains(text, "--message-id local-uuid") {
		t.Fatalf("panel prompt must not use the reply endpoint:\n%s", text)
	}
}

func TestFinishTaskFallsBackWhenQuotedReplyFails(t *testing.T) {
	setupTestHome(t)
	logPath, _ := installStubLarkCLI(t)
	t.Setenv("STUB_LARK_FAIL_REPLY", "1")
	store := NewStore()
	enabled := true
	if _, err := store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "ou_owner", "ownerName": "Owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{OwnerOpenID: "ou_owner", MainChatID: "oc_main", Bindings: map[string]*FeishuBinding{}}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	task := &chatTask{Kind: "main", SessionID: FeishuMainSessionID, MessageID: "om_user_2", ReplyToMessage: true, ReplyChatID: "oc_main", UserID: "ou_owner"}
	d.finishTask(task, "opensider-test", "fallback answer", agentrun.Result{})
	raw, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	text := string(raw)
	if !strings.Contains(text, "+messages-reply") || !strings.Contains(text, "+messages-send") || !strings.Contains(text, "oc_main") {
		t.Fatalf("expected reply attempt followed by fallback send:\n%s", text)
	}
}

func TestOtherUserGroupAccess(t *testing.T) {
	binding := &FeishuBinding{}
	if !shouldDenyGroupSender(binding, "ou_other", "ou_owner") {
		t.Fatal("non-owner should be denied when respondToOthers is false")
	}
	if shouldDenyGroupSender(binding, "ou_owner", "ou_owner") {
		t.Fatal("owner must not be denied")
	}
	if shouldDenyGroupSender(binding, "ou_other", "") {
		t.Fatal("unknown owner must not block senders")
	}
	binding.RespondToOthers = true
	if shouldDenyGroupSender(binding, "ou_other", "ou_owner") {
		t.Fatal("non-owner should be allowed when respondToOthers is true")
	}
	if got := otherUserDeniedText("Owner"); got != "您当前无权与机器人聊天，如需开通请联系 Owner" {
		t.Fatalf("unexpected denial text: %q", got)
	}
	if got := otherUserDeniedText(""); got != "您当前无权与机器人聊天，如需开通请联系 管理员" {
		t.Fatalf("unexpected fallback denial text: %q", got)
	}
}

func TestGroupMessageDeniesOtherUserByDefault(t *testing.T) {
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
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		OwnerName:   "Owner",
		Bindings: map[string]*FeishuBinding{
			"oc_123": {
				ChatID:      "oc_123",
				Name:        "Project chat",
				SessionID:   "session-1",
				Origin:      "session",
				MemberCount: 2,
				Humans:      []string{"ou_owner", "ou_other"},
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	d.handleGroupMessage("opensider-test",
		map[string]any{"content": map[string]any{"text": "@OpenSider hi"}},
		"om_1", "oc_123", "ou_other", "text", map[string]any{"text": "@OpenSider hi"},
		BotIdentity{OpenID: "ou_bot", Name: "OpenSider"})
	if len(d.queues) != 0 {
		t.Fatalf("denied message must not enqueue a task: %#v", d.queues)
	}
	rawLog, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(rawLog), "+messages-send") || !strings.Contains(string(rawLog), "您当前无权与机器人聊天，如需开通请联系 Owner") {
		t.Fatalf("expected denial message, got: %s", rawLog)
	}
}

func TestFeishuSyncPersistsMainConfigBeforeDaemonReady(t *testing.T) {
	setupTestHome(t)
	d := NewDaemon()
	payload, err := json.Marshal(map[string]any{
		"providerId":   "opencode",
		"modelId":      "deepseek/deepseek-flash",
		"cwd":          "/tmp/project",
		"optionValues": map[string]string{"effort": "max"},
	})
	if err != nil {
		t.Fatal(err)
	}
	resp := d.handleIPC(IPCMessage{Event: "feishu.sync", Payload: payload})
	if !resp.OK || resp.Error != "" {
		t.Fatalf("feishu.sync failed: %#v", resp)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if state.MainProviderID != "opencode" || state.MainModelID != "deepseek/deepseek-flash" ||
		state.MainCwd != "/tmp/project" || state.MainOptionValues["effort"] != "max" {
		t.Fatalf("main config was not persisted before daemon ready: %#v", state)
	}
}

func TestFeishuMainConfigPersistsAndClearsOptionValues(t *testing.T) {
	setupTestHome(t)
	d := NewDaemon()
	send := func(payload map[string]any) IPCMessage {
		t.Helper()
		raw, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		resp := d.handleIPC(IPCMessage{Event: "feishu.mainConfig", Payload: raw})
		if !resp.OK || resp.Error != "" {
			t.Fatalf("feishu.mainConfig failed: %#v", resp)
		}
		return resp
	}
	send(map[string]any{
		"providerId":   "opencode",
		"modelId":      "deepseek/deepseek-flash",
		"optionValues": map[string]string{"effort": "max", "ignored": ""},
	})
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if !sameStringMap(state.MainOptionValues, map[string]string{"effort": "max"}) {
		t.Fatalf("main option values not persisted: %#v", state.MainOptionValues)
	}

	send(map[string]any{"optionValues": map[string]string{}})
	state, err = LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if len(state.MainOptionValues) != 0 {
		t.Fatalf("empty option values must clear the stored map: %#v", state.MainOptionValues)
	}

	send(map[string]any{"optionValues": map[string]string{"effort": "high"}})
	send(map[string]any{"modelId": "opencode/big-pickle"})
	state, err = LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if state.MainModelID != "opencode/big-pickle" || len(state.MainOptionValues) != 0 {
		t.Fatalf("model change without options must clear stale option values: %#v", state)
	}
}

func TestUnbindDetachesSessionBindingAsExternal(t *testing.T) {
	setupTestHome(t)
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		OwnerName:   "Owner",
		Bindings: map[string]*FeishuBinding{
			"oc_chat": {
				ChatID:             "oc_chat",
				Name:               "Project chat",
				SessionID:          "session-1",
				Origin:             "session",
				CanDissolve:        true,
				Cwd:                "/tmp/project",
				ProviderID:         "opencode",
				ModelID:            "deepseek/deepseek-flash",
				ACPSessionID:       "ses_1",
				ACPSessionProvider: "opencode",
				RespondToAll:       true,
				RespondToOthers:    true,
				MemberCount:        3,
				Humans:             []string{"ou_owner"},
				HumanNames:         map[string]string{"ou_owner": "Owner"},
				MultiUserNotified:  true,
				CreatedAt:          100,
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if err := AppendJournal("session-1", JournalEvent{
		Type: "binding", SessionID: "session-1", ChatID: "oc_chat",
		ProviderID: "opencode", ACPSessionID: "ses_1", ACPSessionProvider: "opencode",
		CreatedAt: time.Now().Format(time.RFC3339),
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	payload, _ := json.Marshal(map[string]string{"sessionId": "session-1", "chatId": "oc_chat"})
	resp := d.handleIPC(IPCMessage{Event: "feishu.unbind", Payload: payload})
	if !resp.OK || resp.Error != "" {
		t.Fatalf("unbind failed: %#v", resp)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	detached := BindingByChat(state, "oc_chat")
	if detached == nil {
		t.Fatal("binding should remain as an external binding")
	}
	if detached.Origin != "external" || detached.SessionID != feishuGroupSessionID("oc_chat") {
		t.Fatalf("binding was not detached as external: %#v", detached)
	}
	if !detached.RespondToAll || !detached.RespondToOthers {
		t.Fatalf("response settings were not preserved: %#v", detached)
	}
	if detached.Name != "Project chat" || detached.MemberCount != 3 || detached.HumanNames["ou_owner"] != "Owner" {
		t.Fatalf("group metadata was not preserved: %#v", detached)
	}
	if detached.Cwd != "" || detached.ProviderID != "" || detached.ModelID != "" || detached.ACPSessionID != "" || detached.ACPSessionProvider != "" {
		t.Fatalf("session routing fields were not cleared: %#v", detached)
	}
	if _, err := os.Stat(journalPath("session-1")); !os.IsNotExist(err) {
		t.Fatalf("session journal should be cleared: %v", err)
	}
	if d.repairExternalBindingsLocked(state) {
		t.Fatal("detached group must not be repaired back to the deleted session")
	}
}

func TestUnbindKeepsExternalBindingConfig(t *testing.T) {
	setupTestHome(t)
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "ou_owner",
		OwnerName:   "Owner",
		Bindings: map[string]*FeishuBinding{
			"oc_external": {
				ChatID:          "oc_external",
				Name:            "External chat",
				SessionID:       feishuGroupSessionID("oc_external"),
				Origin:          "external",
				CanDissolve:     true,
				RespondToAll:    true,
				RespondToOthers: true,
				MemberCount:     2,
				CreatedAt:       100,
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if err := AppendJournal(feishuGroupSessionID("oc_external"), JournalEvent{
		Type: "message", ID: "m1", Role: "user", Text: "hello", CreatedAt: time.Now().Format(time.RFC3339),
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	payload, _ := json.Marshal(map[string]string{"sessionId": feishuGroupSessionID("oc_external"), "chatId": "oc_external"})
	resp := d.handleIPC(IPCMessage{Event: "feishu.unbind", Payload: payload})
	if !resp.OK || resp.Error != "" {
		t.Fatalf("unbind failed: %#v", resp)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	kept := BindingByChat(state, "oc_external")
	if kept == nil || kept.Origin != "external" || kept.SessionID != feishuGroupSessionID("oc_external") {
		t.Fatalf("external binding should remain intact: %#v", kept)
	}
	if !kept.RespondToAll || !kept.RespondToOthers {
		t.Fatalf("external response settings were not preserved: %#v", kept)
	}
	if _, err := os.Stat(journalPath(feishuGroupSessionID("oc_external"))); !os.IsNotExist(err) {
		t.Fatalf("external session journal should be cleared: %v", err)
	}
}

func TestUnbindWithoutBindingClearsOrphanJournal(t *testing.T) {
	setupTestHome(t)
	if err := SaveFeishuState(&FeishuState{
		Bindings: map[string]*FeishuBinding{
			"oc_keep": {
				ChatID:    "oc_keep",
				SessionID: "session-keep",
				Origin:    "session",
				CreatedAt: 100,
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	orphan := feishuGroupSessionID("oc_orphan")
	if err := AppendJournal(orphan, JournalEvent{
		Type:      "message",
		ID:        "m1",
		Role:      "user",
		Text:      "old message",
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}); err != nil {
		t.Fatal(err)
	}
	if err := AppendJournal("session-keep", JournalEvent{
		Type:      "message",
		ID:        "m2",
		Role:      "user",
		Text:      "keep me",
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	payload, _ := json.Marshal(map[string]string{"sessionId": orphan, "chatId": "oc_orphan"})
	resp := d.handleIPC(IPCMessage{Event: "feishu.unbind", Payload: payload})
	if !resp.OK || resp.Error != "" {
		t.Fatalf("unbind without binding failed: %#v", resp)
	}
	if _, err := os.Stat(journalPath(orphan)); !os.IsNotExist(err) {
		t.Fatalf("orphan session journal should be cleared: %v", err)
	}
	if _, err := os.Stat(journalPath("session-keep")); err != nil {
		t.Fatalf("unrelated session journal should be kept: %v", err)
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if BindingByChat(state, "oc_keep") == nil {
		t.Fatal("unrelated binding should be preserved")
	}
}
