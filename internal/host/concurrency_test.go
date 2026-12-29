package host

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/workspace"
)

// Two sessions bound to different Agents must be able to execute at the same time:
// each prompt goes to its own provider runtime, receives only its own per-session
// model/options, and neither runtime is stopped or reused by the other session.
func TestConcurrentSessionsOnDifferentProvidersStayIsolated(t *testing.T) {
	setupHostConfigHome(t)
	workspace.Ensure()
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 is not available")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "fake-concurrent-acp.py")
	if err := os.WriteFile(script, []byte(fakeConcurrentAgent), 0o755); err != nil {
		t.Fatal(err)
	}
	traceA := filepath.Join(dir, "trace-a.jsonl")
	traceB := filepath.Join(dir, "trace-b.jsonl")
	release := filepath.Join(dir, "release")
	t.Cleanup(func() { _ = os.WriteFile(release, []byte("1"), 0o600) })

	const agentA = "test-concurrent-agent-a"
	const agentB = "test-concurrent-agent-b"
	detect.RememberResolved(detect.ResolvedAgent{
		Profile: detect.AgentProfile{
			ID: agentA, Name: "Agent A",
			Env: map[string]string{"FAKE_ACP_TRACE": traceA, "FAKE_ACP_ID": "a", "FAKE_ACP_RELEASE": release},
		},
		Command: python, Args: []string{script},
	})
	detect.RememberResolved(detect.ResolvedAgent{
		Profile: detect.AgentProfile{
			ID: agentB, Name: "Agent B",
			Env: map[string]string{"FAKE_ACP_TRACE": traceB, "FAKE_ACP_ID": "b", "FAKE_ACP_RELEASE": release},
		},
		Command: python, Args: []string{script},
	})

	h := &Host{providers: map[string]*providerState{}, hostState: "ready"}
	runtimeA, err := h.spawnRuntimeFor(agentA, false)
	if err != nil {
		t.Fatal(err)
	}
	defer runtimeA.client.Stop()
	runtimeB, err := h.spawnRuntimeFor(agentB, false)
	if err != nil {
		t.Fatal(err)
	}
	defer runtimeB.client.Stop()

	open := func(localID, providerID, modelID, effort string) string {
		h.updateDesiredFromMsg(map[string]any{
			"type": "session.config", "localSessionId": localID, "providerId": providerID,
			"modelId": modelID, "optionValues": map[string]any{"thought_level": effort},
		})
		runtime := runtimeA
		if providerID == agentB {
			runtime = runtimeB
		}
		opened, err := withBinding(h, runtime, runtime.client.CreateSession)
		if err != nil {
			t.Fatal(err)
		}
		h.recordSessionACP(localID, opened.SessionID)
		return opened.SessionID
	}
	sessionA := open("local-a", agentA, "model-a", "high")
	sessionB := open("local-b", agentB, "model-b", "low")

	var wg sync.WaitGroup
	errs := make(chan error, 2)
	run := func(sessionID, localID, providerID, modelID, effort, text string) {
		defer wg.Done()
		errs <- h.handlePrompt(map[string]any{
			"type": "prompt", "text": text, "sessionId": sessionID,
			"localSessionId": localID, "providerId": providerID,
			"modelId": modelID, "optionValues": map[string]any{"thought_level": effort},
		})
	}
	wg.Add(2)
	go run(sessionA, "local-a", agentA, "model-a", "high", "task for A")
	go run(sessionB, "local-b", agentB, "model-b", "low", "task for B")

	deadline := time.Now().Add(5 * time.Second)
	for {
		h.mu.Lock()
		both := runtimeA.prompting && runtimeB.prompting
		h.mu.Unlock()
		if both {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the two provider runtimes did not enter prompting concurrently")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err := os.WriteFile(release, []byte("1"), 0o600); err != nil {
		t.Fatal(err)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent prompt failed: %v", err)
		}
	}

	checkTrace := func(name, path, ownModel, ownEffort, ownTask, otherModel, otherTask string) {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("%s trace: %v", name, err)
		}
		text := string(raw)
		for _, want := range []string{
			`"configId": "model", "value": "` + ownModel + `"`,
			`"configId": "thought_level", "value": "` + ownEffort + `"`,
			ownTask,
		} {
			if !strings.Contains(text, want) {
				t.Fatalf("%s trace missing %q:\n%s", name, want, text)
			}
		}
		for _, unwanted := range []string{otherTask, `"` + otherModel + `"`} {
			if strings.Contains(text, unwanted) {
				t.Fatalf("%s trace leaked %q:\n%s", name, unwanted, text)
			}
		}
	}
	checkTrace("agent A", traceA, "model-a", "high", "task for A", "model-b", "task for B")
	checkTrace("agent B", traceB, "model-b", "low", "task for B", "model-a", "task for A")
	if runtimeA.client.GetSessionID() != sessionA || runtimeB.client.GetSessionID() != sessionB {
		t.Fatalf("runtime session bindings drifted: a=%q b=%q", runtimeA.client.GetSessionID(), runtimeB.client.GetSessionID())
	}
}

const fakeConcurrentAgent = `#!/usr/bin/env python3
import json, os, sys, time

trace = os.environ.get("FAKE_ACP_TRACE", "")
agent_id = os.environ.get("FAKE_ACP_ID", "x")
release = os.environ.get("FAKE_ACP_RELEASE", "")
session = agent_id + "-session"
model = "model-" + agent_id
effort = "high" if agent_id == "a" else "low"

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def record(entry):
    if trace:
        with open(trace, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry) + "\n")

def options():
    return [
        {"id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": model,
         "options": [{"value": "model-a", "name": "Model A"}, {"value": "model-b", "name": "Model B"}]},
        {"id": "thought_level", "name": "Effort", "category": "thought_level", "type": "select", "currentValue": effort,
         "options": [{"value": "low", "name": "Low"}, {"value": "high", "name": "High"}]},
    ]

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": 1}})
    elif method == "session/new":
        send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": session, "configOptions": options()}})
    elif method == "session/set_config_option":
        config_id = params.get("configId")
        value = params.get("value")
        record({"method": method, "configId": config_id, "value": value})
        if config_id == "model":
            model = value
        elif config_id == "thought_level":
            effort = value
        send({"jsonrpc": "2.0", "id": mid, "result": {"configOptions": options()}})
    elif method == "session/prompt":
        prompt = "\n".join(block.get("text", "") for block in (params.get("prompt") or []))
        record({"method": method, "prompt": prompt})
        send({"jsonrpc": "2.0", "method": "session/update", "params": {
            "sessionId": session,
            "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "reply " + agent_id}},
        }})
        deadline = time.time() + 20
        while release and not os.path.exists(release) and time.time() < deadline:
            time.sleep(0.02)
        send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
    elif method == "session/load":
        send({"jsonrpc": "2.0", "id": mid, "result": {"configOptions": options()}})
    else:
        if mid is not None:
            send({"jsonrpc": "2.0", "id": mid, "result": {}})
`
