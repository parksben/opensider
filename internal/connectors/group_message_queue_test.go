package connectors

import (
	"fmt"
	"testing"
	"time"
)

func TestConsecutiveGroupMessagesQueueWhileBusy(t *testing.T) {
	setupTestHome(t)
	installStubLarkCLI(t)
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
			"oc_chat": {
				ChatID:           "oc_chat",
				Name:             "PA PC 开发",
				SessionID:        "session-1",
				Origin:           "session",
				MemberCount:      1,
				MembersCheckedAt: time.Now().UnixMilli(),
			},
		},
	}); err != nil {
		t.Fatal(err)
	}
	d := NewDaemon()
	q := d.queueFor("oc_chat")
	q.mu.Lock()
	q.running = true
	q.draining = true
	q.mu.Unlock()

	for idx, messageID := range []string{"om_first", "om_second"} {
		text := fmt.Sprintf("message %d", idx+1)
		d.handleMessageEvent(map[string]any{
			"message_id":   messageID,
			"chat_id":      "oc_chat",
			"chat_type":    "group",
			"message_type": "text",
			"sender_id":    "ou_owner",
			"sender_type":  "user",
			"content":      map[string]any{"text": text},
		})
	}

	queued := d.queuedTasksSnapshot()["session-1"]
	if len(queued) != 2 {
		t.Fatalf("expected both consecutive messages in the queue, got %#v", queued)
	}
	if queued[0]["messageId"] != "om_first" || queued[0]["text"] != "message 1" ||
		queued[1]["messageId"] != "om_second" || queued[1]["text"] != "message 2" {
		t.Fatalf("unexpected queue order/content: %#v", queued)
	}

	q.mu.Lock()
	tasks := append([]*chatTask(nil), q.items...)
	q.mu.Unlock()
	for _, task := range tasks {
		d.waitTaskReaction(task)
	}
}
