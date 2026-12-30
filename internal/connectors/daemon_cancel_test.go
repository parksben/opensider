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

func TestPanelConversationInterruptStopsActiveAndQueued(t *testing.T) {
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
	q.items = []*chatTask{{Kind: "group", ChatID: "chat", SessionID: "s", MessageID: "m-stale"}}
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
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		events, err := ReadJournal("s")
		if err == nil {
			hasNew, hasStale := false, false
			for _, event := range events {
				if event.ID == "u-new" && event.Role == "user" {
					hasNew = true
				}
				if event.ID == "m-stale" {
					hasStale = true
				}
			}
			if hasNew && !hasStale {
				return
			}
		}
		time.Sleep(30 * time.Millisecond)
	}
	events, _ := ReadJournal("s")
	t.Fatalf("interrupt did not replace the queue with the new prompt: %#v", events)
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
