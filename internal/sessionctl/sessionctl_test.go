package sessionctl

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWatchAndWaitResult(t *testing.T) {
	root := t.TempDir()
	t.Setenv("OPENSIDER_SESSION_CONTROL_DIR", root)
	cmd := Command{ID: "cmd-1", Action: "list", CreatedAt: time.Now().UTC()}
	if err := WriteCommand(cmd); err != nil {
		t.Fatal(err)
	}
	got := make(chan Command, 1)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := Watch(ctx, func(command Command) { got <- command }); err != nil {
		t.Fatal(err)
	}
	select {
	case received := <-got:
		if received.ID != cmd.ID || received.Action != "list" {
			t.Fatalf("unexpected command: %#v", received)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("watcher did not pick up the command")
	}
	if err := WriteResultAt(root, Result{ID: cmd.ID, OK: true, Data: map[string]any{"sessions": []any{}}}); err != nil {
		t.Fatal(err)
	}
	res, err := WaitResult(cmd.ID, 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if !res.OK || res.ID != cmd.ID {
		t.Fatalf("unexpected result: %#v", res)
	}
	if _, err := os.Stat(filepath.Join(ResultsDirAt(root), cmd.ID+".json")); !os.IsNotExist(err) {
		t.Fatalf("result file should be consumed, stat err=%v", err)
	}
}

func TestWaitResultTimeoutRemovesPendingCommand(t *testing.T) {
	root := t.TempDir()
	t.Setenv("OPENSIDER_SESSION_CONTROL_DIR", root)
	cmd := Command{ID: "cmd-2", Action: "list", CreatedAt: time.Now().UTC()}
	if err := WriteCommand(cmd); err != nil {
		t.Fatal(err)
	}
	if _, err := WaitResult(cmd.ID, 150*time.Millisecond); !errors.Is(err, ErrTimeout) {
		t.Fatalf("expected timeout, got %v", err)
	}
	if _, err := os.Stat(filepath.Join(CommandsDirAt(root), cmd.ID+".json")); !os.IsNotExist(err) {
		t.Fatalf("pending command should be removed on timeout, stat err=%v", err)
	}
}
