package connectors

import (
	"encoding/json"
	"os"
	"sync"
	"testing"
	"time"
)

func TestIPCServerServesRequestsConcurrently(t *testing.T) {
	// TempDir paths are too long for a unix socket address on macOS; keep the base short.
	base := os.TempDir()
	if info, statErr := os.Stat("/tmp"); statErr == nil && info.IsDir() {
		base = "/tmp"
	}
	home, err := os.MkdirTemp(base, "o-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(home) })
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	release := make(chan struct{})
	var once sync.Once
	unblock := func() { once.Do(func() { close(release) }) }
	started := make(chan struct{}, 1)
	server, err := StartIPCServer(func(req IPCMessage) IPCMessage {
		if req.Event == "block" {
			started <- struct{}{}
			<-release
			return IPCMessage{OK: true, Data: encodeData(map[string]any{"blocked": true})}
		}
		return IPCMessage{OK: true, Data: encodeData(map[string]any{"event": req.Event})}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		unblock()
		server.Close()
	}()
	client, err := DialIPC()
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()

	blocked := make(chan error, 1)
	go func() {
		_, err := client.CallTimeout(5*time.Second, "block", nil)
		blocked <- err
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("blocking request never reached the handler")
	}
	// A second command on the same connection must not wait behind the blocked handler:
	// this is what lets cancel overtake a slow prompt or interaction.
	if _, err := client.CallTimeout(2*time.Second, "cancel", nil); err != nil {
		t.Fatalf("concurrent request failed: %v", err)
	}
	unblock()
	select {
	case err := <-blocked:
		if err != nil {
			t.Fatalf("blocked request failed after release: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("blocked request did not finish after release")
	}
}

func TestIPCClientEventsAreNotDroppedWhenConsumerIsSlow(t *testing.T) {
	base := os.TempDir()
	if info, statErr := os.Stat("/tmp"); statErr == nil && info.IsDir() {
		base = "/tmp"
	}
	home, err := os.MkdirTemp(base, "o-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(home) })
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	server, err := StartIPCServer(func(req IPCMessage) IPCMessage {
		return IPCMessage{OK: true, Data: encodeData(map[string]any{})}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	client, err := DialIPC()
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if _, err := client.CallTimeout(2*time.Second, "ping", nil); err != nil {
		t.Fatalf("ping failed: %v", err)
	}
	const total = 700 // well past the old 256-slot drop threshold
	for i := 0; i < total; i++ {
		server.Broadcast("stream", map[string]any{"n": i})
	}
	for i := 0; i < total; i++ {
		select {
		case event := <-client.Events:
			if event.Event != "stream" {
				t.Fatalf("event %d has unexpected name %q", i, event.Event)
			}
			var payload map[string]any
			if err := json.Unmarshal(event.Payload, &payload); err != nil {
				t.Fatalf("event %d payload: %v", i, err)
			}
			if got, _ := payload["n"].(float64); int(got) != i {
				t.Fatalf("event %d arrived out of order with n=%v", i, payload["n"])
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("timed out waiting for event %d", i)
		}
	}
}
