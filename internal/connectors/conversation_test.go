package connectors

import (
	"github.com/parksben/opensider/internal/paths"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReplaceConversationJournalDropsOldBranch(t *testing.T) {
	setupTestHome(t)
	sid := "session"
	if err := AppendJournal(sid, JournalEvent{Type: "message", ID: "old", Role: "assistant", Text: "old reply"}); err != nil {
		t.Fatal(err)
	}
	prefix := []JournalEvent{{Type: "message", ID: "keep", Role: "user", Text: "retained history"}}
	if err := replaceConversationJournal(sid, prefix); err != nil {
		t.Fatal(err)
	}
	events, err := ReadJournal(sid)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 || events[0].ID != "keep" {
		t.Fatalf("history=%v", events)
	}
	context := BuildJournalContext(events, "")
	if !strings.Contains(context, "retained history") || strings.Contains(context, "old reply") {
		t.Fatalf("context=%s", context)
	}
}

func TestJournalUserPreservesPanelOriginAndIdentity(t *testing.T) {
	task := &chatTask{MessageID: "user-new", UserText: "replacement", PanelOrigin: true, Attachments: []JournalAttachment{{Path: "/tmp/file", Name: "file"}}}
	user := journalUser(task)
	if user.ID != "user-new" || user.Source != "plugin" || len(user.Attachments) != 1 {
		t.Fatalf("user=%+v", user)
	}
	task.PanelOrigin = false
	if journalUser(task).Source != "feishu" {
		t.Fatal("Feishu source lost")
	}
}

func TestPanelConversationSeedsHistoryAndQueuesBothEnds(t *testing.T) {
	setupTestHome(t)
	_, bin := installStubLarkCLI(t)
	// Use the owned CLI prefix so installed system lark-cli cannot shadow this stub.
	owned := paths.ClaudeACPBinDir()
	if err := os.MkdirAll(owned, 0755); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(bin, "lark-cli"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(owned, "lark-cli"), raw, 0755); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	enabled := true
	if _, err := d.store.SaveBuiltin(IDFeishu, map[string]string{"profile": "test", "appId": "cli_test", "authMode": "managed", "ownerOpenId": "owner", "authorized": "1", "permissionsOk": "1"}, nil, nil, &enabled); err != nil {
		t.Fatal(err)
	}
	if err := SaveFeishuState(&FeishuState{OwnerOpenID: "owner", Bindings: map[string]*FeishuBinding{"chat": {ChatID: "chat", SessionID: "s", Origin: "session", ACPSessionID: "stale"}}}); err != nil {
		t.Fatal(err)
	}
	q := d.queueFor("chat")
	q.running = true
	req := PanelConversationRequest{SessionID: "s", MessageID: "u-new", Text: "new question", History: []JournalEvent{{Type: "message", ID: "u-old", Role: "user", Text: "old question"}, {Type: "message", ID: "a-old", Role: "assistant", Text: "context answer"}}}
	result, err := d.submitPanelConversation(req)
	if err != nil {
		t.Fatal(err)
	}
	if result["queued"] != true {
		t.Fatalf("not queued: %v", result)
	}
	events, err := ReadJournal("s")
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 2 {
		t.Fatalf("seed missing: %v", events)
	}
	state, _ := LoadFeishuState()
	if state.Bindings["chat"].ACPSessionID != "" || !state.Bindings["chat"].NeedsContext {
		t.Fatal("stale context not invalidated")
	}
	d.enqueueTaskLocked(&chatTask{Kind: "group", ChatID: "chat", SessionID: "s", MessageID: "from-feishu"})
	if len(q.items) != 2 || q.items[0].MessageID != "u-new" || q.items[1].MessageID != "from-feishu" {
		t.Fatalf("queue order=%v", q.items)
	}
	if _, err := d.submitPanelConversation(req); err != nil {
		t.Fatal(err)
	}
	if len(q.items) != 2 {
		t.Fatal("duplicate queued prompt")
	}
	req.Reset = true
	if _, err := d.submitPanelConversation(req); err == nil {
		t.Fatal("reset accepted while running")
	}
	q.running = false
	q.items = nil
	req.MessageID = ""
	req.History = []JournalEvent{{Type: "message", ID: "retained", Role: "user", Text: "new retained prefix"}}
	result, err = d.submitPanelConversation(req)
	if err != nil {
		t.Fatal(err)
	}
	if result["revision"] != int64(1) {
		t.Fatalf("revision=%v", result)
	}
	resetEvents, err := ReadJournal("s")
	if err != nil {
		t.Fatal(err)
	}
	if len(resetEvents) != 1 || resetEvents[0].ID != "retained" {
		t.Fatalf("discarded branch survived: %v", resetEvents)
	}
	req.Reset = false
	req.MessageID = "stale"
	req.Text = "stale question"
	if _, err = d.submitPanelConversation(req); err == nil {
		t.Fatal("stale revision accepted")
	}

}
