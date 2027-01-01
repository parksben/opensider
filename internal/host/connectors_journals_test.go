package host

import (
	"testing"
	"time"

	"github.com/parksben/opensider/internal/connectors"
)

func TestConnectorJournalsSkipOrphanFeishuGroupJournal(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)

	write := func(sessionID string) {
		t.Helper()
		if err := connectors.AppendJournal(sessionID, connectors.JournalEvent{
			Type:      "message",
			ID:        "m-" + sessionID,
			Role:      "user",
			Text:      "hello",
			CreatedAt: time.Now().UTC().Format(time.RFC3339),
		}); err != nil {
			t.Fatal(err)
		}
	}
	write(connectors.FeishuMainSessionID)
	write("feishu-group-oc_bound")
	write("feishu-group-oc_orphan")
	write("panel-session")

	state := &connectors.FeishuState{
		Bindings: map[string]*connectors.FeishuBinding{
			"oc_bound": {
				ChatID:    "oc_bound",
				SessionID: "feishu-group-oc_bound",
				Origin:    "external",
			},
		},
	}
	journals := connectorJournals(state)
	for _, want := range []string{connectors.FeishuMainSessionID, "feishu-group-oc_bound", "panel-session"} {
		if len(journals[want]) == 0 {
			t.Fatalf("expected journal %q to be included: %#v", want, journals)
		}
	}
	if _, ok := journals["feishu-group-oc_orphan"]; ok {
		t.Fatalf("orphan feishu-group journal must not be included: %#v", journals)
	}
}
