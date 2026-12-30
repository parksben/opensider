package connectors

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

func disableAllAgentsForTest(t *testing.T) {
	t.Helper()
	if err := os.MkdirAll(paths.SidebarHome(), 0o700); err != nil {
		t.Fatal(err)
	}
	allDisabled := `{"ids":["cursor","opencode","copilot","codebuddy","claude","codex","gemini","qwen","kimi","iflow","trae","qoder","hermes"]}`
	if err := os.WriteFile(filepath.Join(paths.SidebarHome(), "disabled-agents.json"), []byte(allDisabled), 0o600); err != nil {
		t.Fatal(err)
	}
}

func saveCancelTestState(t *testing.T, revision int64) {
	t.Helper()
	if err := SaveFeishuState(&FeishuState{
		OwnerOpenID: "owner",
		Bindings: map[string]*FeishuBinding{
			"chat": {ChatID: "chat", SessionID: "s", Origin: "session", HistoryRevision: revision},
		},
	}); err != nil {
		t.Fatal(err)
	}
}

func TestMainCancelAcknowledgesAndDropsQueuedTasks(t *testing.T) {
	setupTestHome(t)
	d := NewDaemon()
	saveCancelTestState(t, 0)
	ctx, active := d.beginActiveTaskFor("chat", "s", "m-active", d.ctx)
	q := d.queueFor("chat")
	q.mu.Lock()
	q.running = true
	q.items = []*chatTask{{Kind: "group", ChatID: "chat", SessionID: "s", MessageID: "m-queued"}}
	q.mu.Unlock()
	wound := make(chan struct{})
	go func() {
		<-ctx.Done()
		d.endActiveTask("chat", active)
		close(wound)
	}()

	resp := d.handleIPC(IPCMessage{Event: "feishu.mainCancel", Payload: encodeData(map[string]any{"sessionId": "s", "waitMs": 2000})})
	if !resp.OK {
		t.Fatalf("mainCancel failed: %+v", resp)
	}
	var result map[string]any
	if err := decodeData(resp.Data, &result); err != nil {
		t.Fatal(err)
	}
	if result["cancelled"] != true || result["reason"] != "cancelled" {
		t.Fatalf("unexpected cancel ack: %v", result)
	}
	if result["chatKey"] != "chat" || result["activeMessageId"] != "m-active" {
		t.Fatalf("cancel ack lost identity: %v", result)
	}
	if result["droppedQueued"] != float64(1) {
		t.Fatalf("queued task was not dropped: %v", result)
	}
	ids, _ := result["droppedMessageIds"].([]any)
	if len(ids) != 1 || ids[0] != "m-queued" {
		t.Fatalf("dropped message ids=%v", result["droppedMessageIds"])
	}
	q.mu.Lock()
	remaining := len(q.items)
	q.mu.Unlock()
	if remaining != 0 {
		t.Fatalf("queue still holds %d tasks", remaining)
	}
	select {
	case <-wound:
	case <-time.After(2 * time.Second):
		t.Fatal("active task was not cancelled by mainCancel")
	}
}

func TestMainCancelWithoutActiveTurnReportsIdle(t *testing.T) {
	setupTestHome(t)
	d := NewDaemon()
	saveCancelTestState(t, 0)
	resp := d.handleIPC(IPCMessage{Event: "feishu.mainCancel", Payload: encodeData(map[string]any{"sessionId": "s"})})
	if !resp.OK {
		t.Fatalf("mainCancel failed: %+v", resp)
	}
	var result map[string]any
	if err := decodeData(resp.Data, &result); err != nil {
		t.Fatal(err)
	}
	if result["cancelled"] != false || result["reason"] != "idle" {
		t.Fatalf("idle cancel should be explicit: %v", result)
	}
}

func TestPanelConversationInterruptKeepsQueuedTasksBehindReplacement(t *testing.T) {
	setupTestHome(t)
	disableAllAgentsForTest(t)
	installStubLarkCLI(t)
	d := NewDaemon()
	enabled := true
	if _, err := d.store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	saveCancelTestState(t, 0)
	ctx, active := d.beginActiveTaskFor("chat", "s", "m-old", d.ctx)
	q := d.queueFor("chat")
	q.mu.Lock()
	q.running = true
	q.items = []*chatTask{{Kind: "group", ChatID: "chat", ReplyChatID: "chat", SessionID: "s", MessageID: "m-stale", UserText: "stale", PromptText: "stale"}}
	q.mu.Unlock()
	wound := make(chan struct{})
	go func() {
		<-ctx.Done()
		d.endActiveTask("chat", active)
		close(wound)
		// Mimic the real drain loop resuming after processTask returns.
		d.drainQueue("chat", q)
	}()

	if _, err := d.submitPanelConversation(PanelConversationRequest{
		SessionID: "s", MessageID: "u-new", Text: "send now", Interrupt: true,
	}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-wound:
	case <-time.After(2 * time.Second):
		t.Fatal("interrupt did not cancel the active turn")
	}
	// The replacement runs next; the task that was already queued is kept and runs after it.
	events := waitJournal(t, "s", 4)
	order := []string{}
	for _, event := range events {
		if event.Role == "user" {
			order = append(order, event.ID)
		}
	}
	if len(order) < 2 || order[0] != "u-new" || order[1] != "m-stale" {
		t.Fatalf("replacement must run before the remaining queued task: %#v", order)
	}
}

func TestSendNowPromotesQueuedFeishuTaskKeepingOrigin(t *testing.T) {
	setupTestHome(t)
	disableAllAgentsForTest(t)
	installStubLarkCLI(t)
	d := NewDaemon()
	enabled := true
	if _, err := d.store.SaveBuiltin(IDFeishu, map[string]string{
		"profile": "opensider-test", "appId": "cli_test", "authMode": "managed",
		"ownerOpenId": "owner", "authorized": "1", "permissionsOk": "1",
	}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	saveCancelTestState(t, 0)
	ctx, active := d.beginActiveTaskFor("chat", "s", "m-old", d.ctx)
	q := d.queueFor("chat")
	q.mu.Lock()
	q.running = true
	q.items = []*chatTask{
		{Kind: "group", ChatID: "chat", ReplyChatID: "chat", SessionID: "s", MessageID: "u-panel", UserText: "panel queued", PromptText: "panel queued", PanelOrigin: true},
		{Kind: "group", ChatID: "chat", ReplyChatID: "chat", SessionID: "s", MessageID: "m-feishu", UserText: "feishu queued", PromptText: "feishu queued", ReplyToMessage: true},
	}
	q.mu.Unlock()
	wound := make(chan struct{})
	go func() {
		<-ctx.Done()
		d.endActiveTask("chat", active)
		close(wound)
		d.drainQueue("chat", q)
	}()

	result, err := d.submitPanelConversation(PanelConversationRequest{
		SessionID: "s", MessageID: "m-feishu", Text: "feishu queued", Interrupt: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if result["promoted"] != true || result["queued"] != false {
		t.Fatalf("send now should promote the queued task: %v", result)
	}
	<-wound
	events := waitJournal(t, "s", 4)
	order := []string{}
	source := map[string]string{}
	for _, event := range events {
		if event.Type == "message" && event.Role == "user" {
			order = append(order, event.ID)
			source[event.ID] = event.Source
		}
	}
	if len(order) < 2 || order[0] != "m-feishu" || order[1] != "u-panel" {
		t.Fatalf("promoted task must run first, queued panel task after it: %#v", order)
	}
	if source["m-feishu"] != "feishu" {
		t.Fatalf("promoted Feishu task lost its origin: %#v", source)
	}
}

func TestQueuedTaskIPCUpdateDropReorderAndSnapshot(t *testing.T) {
	setupTestHome(t)
	d := NewDaemon()
	saveCancelTestState(t, 0)
	q := d.queueFor("chat")
	q.mu.Lock()
	q.running = true
	q.items = []*chatTask{
		{Kind: "group", ChatID: "chat", ReplyChatID: "chat", SessionID: "s", MessageID: "m1", UserText: "one", PromptText: "one"},
		{Kind: "group", ChatID: "chat", ReplyChatID: "chat", SessionID: "s", MessageID: "m2", UserText: "two", PromptText: "two", PanelOrigin: true},
	}
	q.mu.Unlock()

	call := func(event string, payload any) map[string]any {
		t.Helper()
		resp := d.handleIPC(IPCMessage{Event: event, Payload: encodeData(payload)})
		if !resp.OK {
			t.Fatalf("%s failed: %+v", event, resp)
		}
		var data map[string]any
		if len(resp.Data) > 0 {
			if err := decodeData(resp.Data, &data); err != nil {
				t.Fatal(err)
			}
		}
		return data
	}

	call("feishu.updateQueued", map[string]any{
		"sessionId": "s", "messageId": "m2", "text": "two edited",
		"attachments": []map[string]any{{"name": "note.txt", "path": "/tmp/note.txt"}},
	})
	call("feishu.reorderQueued", map[string]any{"sessionId": "s", "messageIds": []string{"m2", "m1"}})
	snapshot := call("feishu.queuedSnapshot", nil)
	entries, _ := snapshot["s"].([]any)
	if len(entries) != 2 {
		t.Fatalf("snapshot should list both queued tasks: %#v", snapshot)
	}
	first, _ := entries[0].(map[string]any)
	if first["messageId"] != "m2" || first["text"] != "two edited" || first["source"] != "panel" {
		t.Fatalf("reordered snapshot head mismatch: %#v", first)
	}
	if atts, _ := first["attachments"].([]any); len(atts) != 1 {
		t.Fatalf("updated attachments missing from snapshot: %#v", first)
	}
	second, _ := entries[1].(map[string]any)
	if second["messageId"] != "m1" || second["source"] != "feishu" {
		t.Fatalf("snapshot tail mismatch: %#v", second)
	}

	call("feishu.dropQueued", map[string]any{"sessionId": "s", "messageId": "m2"})
	snapshot = call("feishu.queuedSnapshot", nil)
	entries, _ = snapshot["s"].([]any)
	if len(entries) != 1 {
		t.Fatalf("dropped task still in snapshot: %#v", snapshot)
	}
	only, _ := entries[0].(map[string]any)
	if only["messageId"] != "m1" {
		t.Fatalf("unexpected remaining queued task: %#v", only)
	}
}

func TestReapStuckQueuesRestartsDrain(t *testing.T) {
	setupTestHome(t)
	d := NewDaemon()
	q := d.queueFor("orphan")
	q.mu.Lock()
	q.running = true
	q.draining = false
	q.items = []*chatTask{{Kind: "group", ChatID: "orphan", SessionID: "s-orphan", MessageID: "m-orphan"}}
	q.mu.Unlock()

	d.reapStuckQueues()

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		q.mu.Lock()
		done := !q.running && len(q.items) == 0
		q.mu.Unlock()
		if done {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	t.Fatalf("stuck queue was not recovered: running=%t draining=%t items=%d", q.running, q.draining, len(q.items))
}
