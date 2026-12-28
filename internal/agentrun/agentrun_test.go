package agentrun

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"sync"
	"testing"

	"github.com/parksben/opensider/internal/detect"
)

func TestTailRecorderIgnoresReplayBeforeStart(t *testing.T) {
	recorder := &tailRecorder{seenTools: map[string]bool{}}
	recorder.appendText("old assistant reply")
	recorder.noteTool(map[string]any{"toolCallId": "old-tool"})
	recorder.start()
	recorder.appendText("new ")
	recorder.appendText("reply")
	if got := recorder.finalText(); got != "new reply" {
		t.Fatalf("expected only current-turn text, got %q", got)
	}
	recorder.noteTool(map[string]any{"toolCallId": "tool-1"})
	recorder.appendText("final")
	if got := recorder.finalText(); got != "final" {
		t.Fatalf("expected tool update to reset tail, got %q", got)
	}
}

func TestRunIgnoresSessionLoadReplayInFinalText(t *testing.T) {
	t.Setenv("AGENTRUN_FAKE_ACP", "1")
	agent := &detect.ResolvedAgent{
		Profile: detect.AgentProfile{ID: "fake", Name: "Fake"},
		Command: os.Args[0],
		Args:    []string{"-test.run=^TestAgentrunFakeACPHelper$"},
	}
	var mu sync.Mutex
	var streamed []string
	result := Run(context.Background(), Options{
		ProviderID: "fake",
		Agent:      agent,
		SessionID:  "existing-session",
		Prompt:     "hello",
		OnUpdate: func(update map[string]any, _ string) {
			if str(update["sessionUpdate"]) != "agent_message_chunk" {
				return
			}
			mu.Lock()
			streamed = append(streamed, extractChunkText(update["content"]))
			mu.Unlock()
		},
	})
	if result.Err != nil {
		t.Fatal(result.Err)
	}
	if result.SessionID != "existing-session" {
		t.Fatalf("unexpected session id: %q", result.SessionID)
	}
	if result.FinalText != "NEW REPLY" {
		t.Fatalf("replay leaked into final text: %q", result.FinalText)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(streamed) != 1 || streamed[0] != "NEW REPLY" {
		t.Fatalf("expected only the current-turn update, got %#v", streamed)
	}
}

func TestAgentrunFakeACPHelper(t *testing.T) {
	if os.Getenv("AGENTRUN_FAKE_ACP") != "1" {
		t.Skip("helper process for TestRunIgnoresSessionLoadReplayInFinalText")
	}
	enc := json.NewEncoder(os.Stdout)
	write := func(message map[string]any) {
		if err := enc.Encode(message); err != nil {
			os.Exit(1)
		}
	}
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 0, 64*1024), 4<<20)
	for scanner.Scan() {
		var msg map[string]any
		if err := json.Unmarshal(scanner.Bytes(), &msg); err != nil {
			continue
		}
		method, _ := msg["method"].(string)
		id, hasID := msg["id"]
		reply := func(result any) {
			if hasID {
				write(map[string]any{"jsonrpc": "2.0", "id": id, "result": result})
			}
		}
		switch method {
		case "initialize":
			reply(map[string]any{"protocolVersion": 1})
		case "session/load":
			write(map[string]any{
				"jsonrpc": "2.0",
				"method":  "session/update",
				"params": map[string]any{
					"sessionId": "existing-session",
					"update": map[string]any{
						"sessionUpdate": "agent_message_chunk",
						"content":       map[string]any{"type": "text", "text": "OLD REPLAY"},
					},
				},
			})
			reply(map[string]any{})
		case "session/new":
			reply(map[string]any{"sessionId": "new-session"})
		case "session/prompt":
			write(map[string]any{
				"jsonrpc": "2.0",
				"method":  "session/update",
				"params": map[string]any{
					"sessionId": "existing-session",
					"update": map[string]any{
						"sessionUpdate": "agent_message_chunk",
						"content":       map[string]any{"type": "text", "text": "NEW REPLY"},
					},
				},
			})
			reply(map[string]any{"stopReason": "end_turn"})
		default:
			reply(map[string]any{})
		}
	}
	os.Exit(0)
}
