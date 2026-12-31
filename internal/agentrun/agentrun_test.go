package agentrun

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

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

func TestRunAppliesOptionValuesAfterModel(t *testing.T) {
	tracePath := filepath.Join(t.TempDir(), "trace.jsonl")
	t.Setenv("AGENTRUN_FAKE_ACP", "1")
	t.Setenv("AGENTRUN_FAKE_TRACE", tracePath)
	agent := &detect.ResolvedAgent{
		Profile: detect.AgentProfile{ID: "fake", Name: "Fake"},
		Command: os.Args[0],
		Args:    []string{"-test.run=^TestAgentrunFakeACPHelper$"},
	}
	result := Run(context.Background(), Options{
		ProviderID:   "fake",
		Agent:        agent,
		ModelID:      "deepseek/deepseek-flash",
		OptionValues: map[string]string{"effort": "max"},
		Prompt:       "hello",
	})
	if result.Err != nil {
		t.Fatal(result.Err)
	}
	raw, err := os.ReadFile(tracePath)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected model then option set, got %q", string(raw))
	}
	var modelSet, optionSet map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &modelSet); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(lines[1]), &optionSet); err != nil {
		t.Fatal(err)
	}
	if modelSet["configId"] != "model" || modelSet["value"] != "deepseek/deepseek-flash" {
		t.Fatalf("expected model before options, got %#v", modelSet)
	}
	if optionSet["configId"] != "effort" || optionSet["value"] != "max" {
		t.Fatalf("option value was not applied: %#v", optionSet)
	}
}

func TestRunEmptyPermissionPolicyUsesInteractiveHookWithoutTouchingACPConfig(t *testing.T) {
	tracePath := filepath.Join(t.TempDir(), "trace.jsonl")
	t.Setenv("AGENTRUN_FAKE_ACP", "1")
	t.Setenv("AGENTRUN_FAKE_PERMISSION", "1")
	t.Setenv("AGENTRUN_FAKE_ALLOW_ALL", "1")
	t.Setenv("AGENTRUN_FAKE_TRACE", tracePath)
	agent := &detect.ResolvedAgent{Profile: detect.AgentProfile{ID: "copilot", Name: "Copilot"}, Command: os.Args[0], Args: []string{"-test.run=^TestAgentrunFakeACPHelper$"}}
	called := ""
	result := Run(context.Background(), Options{
		ProviderID: "copilot",
		Agent:      agent,
		Prompt:     "hello",
		Interactive: func(_ context.Context, kind string, _ map[string]any) (any, error) {
			called = kind
			return map[string]any{"outcome": map[string]any{"outcome": "selected", "optionId": "allow"}}, nil
		},
	})
	if result.Err != nil {
		t.Fatal(result.Err)
	}
	if called != "permission" {
		t.Fatalf("interactive hook called with %q, want permission", called)
	}
	if result.FinalText != "NEW REPLY" {
		t.Fatalf("result=%+v", result)
	}
	raw, _ := os.ReadFile(tracePath)
	if strings.Contains(string(raw), "allow_all") {
		t.Fatalf("empty policy must not push ACP permission config: %s", string(raw))
	}
}

func TestRunAutoPermissionPolicySkipsInteractiveHook(t *testing.T) {
	t.Setenv("AGENTRUN_FAKE_ACP", "1")
	t.Setenv("AGENTRUN_FAKE_PERMISSION", "1")
	agent := &detect.ResolvedAgent{Profile: detect.AgentProfile{ID: "fake", Name: "Fake"}, Command: os.Args[0], Args: []string{"-test.run=^TestAgentrunFakeACPHelper$"}}
	called := false
	result := Run(context.Background(), Options{Agent: agent, Prompt: "hello", PermissionPolicy: "auto", Interactive: func(_ context.Context, _ string, _ map[string]any) (any, error) { called = true; return nil, nil }})
	if result.Err != nil {
		t.Fatal(result.Err)
	}
	if called {
		t.Fatal("auto permission policy called interactive hook")
	}
	if result.FinalText != "NEW REPLY" {
		t.Fatalf("result=%+v", result)
	}
}

func TestRunIdleTimeoutAllowsLongStreamingTurns(t *testing.T) {
	t.Setenv("AGENTRUN_FAKE_ACP", "1")
	t.Setenv("AGENTRUN_FAKE_STREAM_COUNT", "6")
	t.Setenv("AGENTRUN_FAKE_STREAM_MS", "100")
	agent := &detect.ResolvedAgent{
		Profile: detect.AgentProfile{ID: "fake", Name: "Fake"},
		Command: os.Args[0],
		Args:    []string{"-test.run=^TestAgentrunFakeACPHelper$"},
	}
	started := time.Now()
	result := Run(context.Background(), Options{Agent: agent, Prompt: "hello", Timeout: 350 * time.Millisecond})
	if result.Err != nil {
		t.Fatalf("a streaming turn must not hit the idle timeout: %v", result.Err)
	}
	if elapsed := time.Since(started); elapsed < 500*time.Millisecond {
		t.Fatalf("expected a turn longer than the idle timeout, took %s", elapsed)
	}
	if result.FinalText != strings.Repeat("x", 6) {
		t.Fatalf("unexpected streamed text: %q", result.FinalText)
	}
}

func TestRunIdleTimeoutCancelsSilentTurn(t *testing.T) {
	t.Setenv("AGENTRUN_FAKE_ACP", "1")
	t.Setenv("AGENTRUN_FAKE_SILENT", "1")
	agent := &detect.ResolvedAgent{
		Profile: detect.AgentProfile{ID: "fake", Name: "Fake"},
		Command: os.Args[0],
		Args:    []string{"-test.run=^TestAgentrunFakeACPHelper$"},
	}
	started := time.Now()
	result := Run(context.Background(), Options{Agent: agent, Prompt: "hello", Timeout: 200 * time.Millisecond})
	if result.Err == nil || result.Err.Error() != "execution timed out" {
		t.Fatalf("expected an idle timeout, got %v", result.Err)
	}
	if elapsed := time.Since(started); elapsed > 3*time.Second {
		t.Fatalf("idle timeout fired too late: %s", elapsed)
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
	tracePath := os.Getenv("AGENTRUN_FAKE_TRACE")
	record := func(entry map[string]any) {
		if tracePath == "" {
			return
		}
		raw, err := json.Marshal(entry)
		if err != nil {
			return
		}
		f, err := os.OpenFile(tracePath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			return
		}
		_, _ = f.Write(append(raw, '\n'))
		_ = f.Close()
	}
	modelID := "opencode/big-pickle"
	effort := "low"
	configOptions := func() []any {
		options := []any{
			map[string]any{
				"id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": modelID,
				"options": []any{
					map[string]any{"value": "opencode/big-pickle", "name": "Big Pickle"},
					map[string]any{"value": "deepseek/deepseek-flash", "name": "DeepSeek Flash"},
				},
			},
		}
		if modelID == "deepseek/deepseek-flash" {
			options = append(options, map[string]any{
				"id": "effort", "name": "Effort", "category": "thought_level", "type": "select", "currentValue": effort,
				"options": []any{
					map[string]any{"value": "low", "name": "Low"},
					map[string]any{"value": "max", "name": "Max"},
				},
			})
		}
		if os.Getenv("AGENTRUN_FAKE_ALLOW_ALL") == "1" {
			options = append(options, map[string]any{
				"id": "allow_all", "name": "Allow All", "category": "permissions", "type": "select", "currentValue": "on",
				"options": []any{
					map[string]any{"value": "on", "name": "On"},
					map[string]any{"value": "off", "name": "Off"},
				},
			})
		}
		return options
	}
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 0, 64*1024), 4<<20)
	silentPrompt := false
	chunkText := func(text string) map[string]any {
		return map[string]any{
			"jsonrpc": "2.0",
			"method":  "session/update",
			"params": map[string]any{
				"sessionId": "existing-session",
				"update": map[string]any{
					"sessionUpdate": "agent_message_chunk",
					"content":       map[string]any{"type": "text", "text": text},
				},
			},
		}
	}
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
			reply(map[string]any{"sessionId": "new-session", "configOptions": configOptions()})
		case "session/set_config_option":
			params, _ := msg["params"].(map[string]any)
			configID := str(params["configId"])
			value := str(params["value"])
			record(map[string]any{"method": method, "configId": configID, "value": value})
			if configID == "model" {
				modelID = value
				if modelID == "deepseek/deepseek-flash" {
					effort = "low"
				}
			}
			if configID == "effort" {
				effort = value
			}
			reply(map[string]any{"configOptions": configOptions()})
		case "session/cancel":
			if silentPrompt {
				os.Exit(0)
			}
		case "session/prompt":
			if os.Getenv("AGENTRUN_FAKE_SILENT") == "1" {
				write(chunkText("PARTIAL"))
				silentPrompt = true
				continue
			}
			if raw := os.Getenv("AGENTRUN_FAKE_STREAM_COUNT"); raw != "" {
				count, _ := strconv.Atoi(raw)
				ms, _ := strconv.Atoi(os.Getenv("AGENTRUN_FAKE_STREAM_MS"))
				for i := 0; i < count; i++ {
					write(chunkText("x"))
					if ms > 0 {
						time.Sleep(time.Duration(ms) * time.Millisecond)
					}
				}
				reply(map[string]any{"stopReason": "end_turn"})
				continue
			}
			if os.Getenv("AGENTRUN_FAKE_PERMISSION") == "1" {
				write(map[string]any{"jsonrpc": "2.0", "id": 900, "method": "session/request_permission", "params": map[string]any{"sessionId": "new-session", "options": []any{map[string]any{"optionId": "allow", "name": "Allow once", "kind": "allow_once"}}}})
				if !scanner.Scan() {
					os.Exit(2)
				}
				var answer map[string]any
				_ = json.Unmarshal(scanner.Bytes(), &answer)
				result, _ := answer["result"].(map[string]any)
				outcome, _ := result["outcome"].(map[string]any)
				if outcome["optionId"] != "allow" {
					os.Exit(3)
				}
			}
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
