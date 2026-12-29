package connectors

import (
	"sync"
	"testing"
	"time"
)

func TestInteractionReplyFirstResponseWinsAndSnapshotsResolve(t *testing.T) {
	d := NewDaemon()
	p := &pendingInteraction{ID: "int-test", SessionID: "feishu-main", Kind: "permission", ExpiresAt: time.Now().Add(time.Minute), Options: map[string]CardOption{"allow": {ID: "allow", Label: "Allow once"}}, ch: make(chan any, 1)}
	d.pending[p.ID] = p
	d.publishInteraction(p, false, "")
	wrong := d.handleIPC(IPCMessage{Event: "feishu.interactionReply", Payload: encodeData(map[string]any{"id": p.ID, "sessionId": "other", "action": "select", "optionId": "allow"})})
	if wrong.OK {
		t.Fatal("wrong session accepted")
	}
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		d.handleIPC(IPCMessage{Event: "feishu.interactionReply", Payload: encodeData(map[string]any{"id": p.ID, "sessionId": p.SessionID, "action": "select", "optionId": "allow"})})
	}()
	go func() {
		defer wg.Done()
		d.resolveInteraction(p, map[string]any{"outcome": "cancelled"}, "已取消", "")
	}()
	wg.Wait()
	if len(p.ch) != 1 {
		t.Fatalf("responses=%d", len(p.ch))
	}
	states := d.interactionSnapshots()
	if len(states) != 1 || states[0]["resolved"] != true {
		t.Fatalf("snapshots=%v", states)
	}
	d.publishInteraction(p, false, "")
	if d.interactionSnapshots()[0]["resolved"] != true {
		t.Fatal("late pending event revived card")
	}
	if len(d.pending) != 0 {
		t.Fatal("resolved request retained")
	}
}

func TestInteractionReplyValidatesQuestionAndPlan(t *testing.T) {
	d := NewDaemon()
	p := &pendingInteraction{ID: "int-q", SessionID: "group", Kind: "ask_question", ExpiresAt: time.Now().Add(time.Minute), Questions: []CardQuestion{{ID: "q", Prompt: "Pick", Options: []CardOption{{ID: "a", Label: "A"}, {ID: "b", Label: "B"}}}}, ch: make(chan any, 1)}
	d.pending[p.ID] = p
	invalid := d.handleIPC(IPCMessage{Event: "feishu.interactionReply", Payload: encodeData(map[string]any{"id": p.ID, "sessionId": "group", "action": "submit", "form": map[string]any{"q_0": []string{"a", "b"}}})})
	if invalid.OK {
		t.Fatal("multiple answers accepted for single choice")
	}
	valid := d.handleIPC(IPCMessage{Event: "feishu.interactionReply", Payload: encodeData(map[string]any{"id": p.ID, "sessionId": "group", "action": "submit", "form": map[string]any{"q_0": []string{"a"}}})})
	if !valid.OK || len(p.ch) != 1 {
		t.Fatalf("question not settled: %+v", valid)
	}
	plan := &pendingInteraction{ID: "int-plan", SessionID: "group", Kind: "plan", ExpiresAt: time.Now().Add(time.Minute), ch: make(chan any, 1)}
	d.pending[plan.ID] = plan
	result := d.handleIPC(IPCMessage{Event: "feishu.interactionReply", Payload: encodeData(map[string]any{"id": plan.ID, "sessionId": "group", "action": "accept"})})
	if !result.OK || len(plan.ch) != 1 {
		t.Fatal("plan not settled")
	}
}

func TestExecutionConfigKeepsMainAndGroupModesSeparate(t *testing.T) {
	setupTestHome(t)
	if err := SaveFeishuState(&FeishuState{Bindings: map[string]*FeishuBinding{"chat": {ChatID: "chat", SessionID: "group"}}}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	for _, payload := range []map[string]any{{"sessionId": FeishuMainSessionID, "modeId": "plan", "policy": "auto"}, {"sessionId": "group", "modeId": "build", "policy": "ask"}} {
		result := d.handleIPC(IPCMessage{Event: "feishu.executionConfig", Payload: encodeData(payload)})
		if !result.OK {
			t.Fatalf("config failed: %+v", result)
		}
	}
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if state.MainModeID != "plan" || state.MainPolicy != "auto" || state.Bindings["chat"].ModeID != "build" || state.Bindings["chat"].Policy != "ask" {
		t.Fatalf("config leaked: %+v", state)
	}
}
