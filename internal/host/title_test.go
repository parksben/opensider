package host

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/models"
)

func TestTitleCollectorKeepsFinalMessageAfterToolCalls(t *testing.T) {
	var collector titleCollector
	collector.handle(map[string]any{
		"sessionUpdate": "agent_message_chunk",
		"content":       map[string]any{"type": "text", "text": "Let me check."},
	})
	collector.handle(map[string]any{"sessionUpdate": "tool_call", "title": "Read file"})
	collector.handle(map[string]any{
		"sessionUpdate": "agent_message_chunk",
		"content":       "Fix login flow",
	})
	if got, want := collector.text(), "Fix login flow"; got != want {
		t.Fatalf("collector text = %q, want %q", got, want)
	}
}

func TestGenerateTitleUsesIsolatedACPAndCurrentModel(t *testing.T) {
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 is not available")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "fake-title-acp.py")
	trace := filepath.Join(dir, "trace.jsonl")
	if err := os.WriteFile(script, []byte(fakeTitleAgent), 0o755); err != nil {
		t.Fatal(err)
	}
	h := &Host{
		currentAgent: &detect.ResolvedAgent{
			Command: python,
			Args:    []string{script},
			Profile: detect.AgentProfile{
				ID:  "fake-title",
				Env: map[string]string{"FAKE_ACP_TRACE": trace},
			},
		},
		catalog: models.Catalog{CurrentID: "model-for-title", ModelConfigID: "model"},
	}

	title, err := h.generateTitle("Name this chat")
	if err != nil {
		t.Fatalf("generateTitle: %v", err)
	}
	if title != "Fix login flow" {
		t.Fatalf("title = %q, want %q", title, "Fix login flow")
	}
	raw, err := os.ReadFile(trace)
	if err != nil {
		t.Fatal(err)
	}
	traceText := string(raw)
	if !strings.Contains(traceText, `"value": "model-for-title"`) {
		t.Fatalf("current model was not applied: %s", traceText)
	}
	if !strings.Contains(traceText, `"prompt": "Name this chat"`) {
		t.Fatalf("prompt did not reach the agent: %s", traceText)
	}
}

func TestGenerateTitleRejectsEmptyResponse(t *testing.T) {
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 is not available")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "fake-title-acp.py")
	if err := os.WriteFile(script, []byte(fakeTitleAgent), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("FAKE_ACP_MODE", "empty")
	h := &Host{
		currentAgent: &detect.ResolvedAgent{
			Command: python,
			Args:    []string{script},
			Profile: detect.AgentProfile{ID: "fake-title"},
		},
	}
	if _, err := h.generateTitle("Name this chat"); err == nil {
		t.Fatal("expected an error for an empty title response")
	}
}

func TestGenerateTitleTimesOutWithoutHanging(t *testing.T) {
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 is not available")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "fake-title-acp.py")
	if err := os.WriteFile(script, []byte(fakeTitleAgent), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OPENSIDER_TITLE_TIMEOUT_MS", "100")
	t.Setenv("FAKE_ACP_MODE", "hang")
	h := &Host{
		currentAgent: &detect.ResolvedAgent{
			Command: python,
			Args:    []string{script},
			Profile: detect.AgentProfile{ID: "fake-title"},
		},
	}
	started := time.Now()
	if _, err := h.generateTitle("Name this chat"); err == nil {
		t.Fatal("expected a timeout error")
	}
	if elapsed := time.Since(started); elapsed > 5*time.Second {
		t.Fatalf("generateTitle took %s; timeout did not stop the process", elapsed)
	}
}

const fakeTitleAgent = `#!/usr/bin/env python3
import json, os, sys, time
trace = os.environ.get("FAKE_ACP_TRACE", "")
mode = os.environ.get("FAKE_ACP_MODE", "ok")
session = "fake-title"

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def record(obj):
    if trace:
        with open(trace, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(obj) + "\n")

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}
    if mid is None:
        continue
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": 1}})
    elif method == "session/new":
        send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": session}})
    elif method == "session/set_config_option":
        record({"method": method, "configId": params.get("configId"), "value": params.get("value")})
        send({"jsonrpc": "2.0", "id": mid, "result": {}})
    elif method == "session/prompt":
        prompt = "\n".join(block.get("text", "") for block in (params.get("prompt") or []))
        record({"method": method, "prompt": prompt})
        if mode == "hang":
            time.sleep(60)
            continue
        if mode == "empty":
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
            continue
        send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": session, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Let me check. "}}}})
        send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": session, "update": {"sessionUpdate": "tool_call", "toolCallId": "call-1", "title": "Read file"}}})
        send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": session, "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Fix login flow"}}}})
        send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
    else:
        send({"jsonrpc": "2.0", "id": mid, "result": {}})
`
