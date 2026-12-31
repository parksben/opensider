package agentrun

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/parksben/opensider/internal/acp"
	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/protocol"
)

type InteractionHook func(ctx context.Context, kind string, params map[string]any) (any, error)

type Options struct {
	ProviderID   string
	Agent        *detect.ResolvedAgent
	Cwd          string
	SessionID    string
	ModelID      string
	OptionValues map[string]string
	Env          map[string]string
	Prompt       string
	// Timeout is the maximum silence (no streamed output or tool activity) allowed before
	// the turn is cancelled. Zero uses DefaultIdleTimeout.
	Timeout          time.Duration
	Interactive      InteractionHook
	PermissionPolicy string
	ModeID           string
	// OnUpdate receives current-turn ACP updates once the prompt starts; replay emitted
	// while binding session/load or session/new is intentionally skipped.
	OnUpdate func(update map[string]any, sessionID string)
}

type Result struct {
	SessionID  string
	FinalText  string
	StopReason string
	Created    bool
	Err        error
}

type tailRecorder struct {
	mu        sync.Mutex
	tail      strings.Builder
	seenTools map[string]bool
	active    bool
}

// start enables recording for the current prompt. Update replay from
// session/load or session/new before this point must not leak into the reply.
func (r *tailRecorder) start() {
	r.mu.Lock()
	r.tail.Reset()
	r.seenTools = map[string]bool{}
	r.active = true
	r.mu.Unlock()
}

func (r *tailRecorder) appendText(text string) {
	if text == "" {
		return
	}
	r.mu.Lock()
	if r.active {
		r.tail.WriteString(text)
	}
	r.mu.Unlock()
}

func (r *tailRecorder) noteTool(update map[string]any) {
	toolID := str(update["toolCallId"])
	if toolID == "" {
		toolID = str(update["tool_call_id"])
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.active {
		return
	}
	if toolID != "" && r.seenTools[toolID] {
		return
	}
	r.tail.Reset()
	if toolID != "" {
		r.seenTools[toolID] = true
	}
}

func (r *tailRecorder) finalText() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return strings.TrimSpace(r.tail.String())
}

func (r *tailRecorder) recording() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.active
}

func str(value any) string {
	if value == nil {
		return ""
	}
	if s, ok := value.(string); ok {
		return s
	}
	return fmt.Sprint(value)
}

func mapSlice(value any) []map[string]any {
	items, ok := value.([]any)
	if !ok {
		return nil
	}
	out := make([]map[string]any, 0, len(items))
	for _, item := range items {
		if entry, ok := item.(map[string]any); ok {
			out = append(out, entry)
		}
	}
	return out
}

var (
	allowDenyPattern   = regexp.MustCompile(`(?i)(reject|deny|cancel|拒绝)`)
	allowAlwaysPattern = regexp.MustCompile(`(?i)(always|unrestricted|始终)`)
	allowPattern       = regexp.MustCompile(`(?i)(once|allow|approve|yes|允许)`)
)

func autoAllowOptionID(params map[string]any) string {
	best := ""
	bestScore := -1
	for _, option := range mapSlice(params["options"]) {
		id := str(option["optionId"])
		if id == "" {
			id = str(option["id"])
		}
		if id == "" {
			continue
		}
		text := strings.ToLower(id + " " + str(option["name"]) + " " + str(option["kind"]))
		score := 1
		switch {
		case allowDenyPattern.MatchString(text):
			score = 0
		case allowAlwaysPattern.MatchString(text):
			score = 3
		case allowPattern.MatchString(text):
			score = 2
		}
		if score > bestScore {
			bestScore, best = score, id
		}
	}
	if bestScore <= 0 {
		return ""
	}
	return best
}

var (
	workspaceWritePattern   = regexp.MustCompile(`(edit|write|delete|move|create|patch|apply)`)
	workspaceBlockedPattern = regexp.MustCompile(`(execute|shell|bash|terminal|command|fetch|http|network|web_search|mcp)`)
)

// workspaceWritePermission mirrors the panel's workspace mode: only file edits inside the
// workspace are auto-approved; command execution and network tools still ask.
func workspaceWritePermission(params map[string]any) bool {
	toolCall, _ := params["toolCall"].(map[string]any)
	hay := strings.ToLower(str(toolCall["kind"]) + " " + str(toolCall["title"]))
	if workspaceBlockedPattern.MatchString(hay) {
		return false
	}
	return workspaceWritePattern.MatchString(hay)
}

func autoCursorResult(method string, params map[string]any) (any, bool) {
	switch method {
	case "cursor/ask_question":
		questions := mapSlice(params["questions"])
		answers := make([]any, 0, len(questions))
		for _, question := range questions {
			selected := []any{}
			if options := mapSlice(question["options"]); len(options) > 0 {
				if optionID := str(options[0]["id"]); optionID != "" {
					selected = append(selected, optionID)
				}
			}
			answers = append(answers, map[string]any{
				"questionId":        str(question["id"]),
				"questionType":      "single",
				"selectedOptionIds": selected,
			})
		}
		return map[string]any{"outcome": map[string]any{"outcome": "answered", "answers": answers}}, true
	case "cursor/create_plan":
		return map[string]any{"outcome": map[string]any{"outcome": "accepted"}}, true
	default:
		return nil, false
	}
}

func extractChunkText(content any) string {
	switch value := content.(type) {
	case string:
		return value
	case map[string]any:
		return str(value["text"])
	default:
		return ""
	}
}

func resolveAgent(providerID string, explicit *detect.ResolvedAgent) (*detect.ResolvedAgent, error) {
	if explicit != nil {
		return explicit, nil
	}
	if resolved := detect.CachedResolved(providerID); resolved != nil {
		return resolved, nil
	}
	if resolved := detect.ResolveProfile(providerID); resolved != nil {
		return resolved, nil
	}
	return nil, fmt.Errorf("could not find an ACP CLI for %s", providerID)
}

// DefaultIdleTimeout is how long a turn may stay silent before it is cancelled. Long turns
// with continuous streamed output or tool activity are never cut off by wall-clock time.
const DefaultIdleTimeout = 5 * time.Minute

func Run(parent context.Context, opts Options) Result {
	result := Result{}
	agent, err := resolveAgent(opts.ProviderID, opts.Agent)
	if err != nil {
		result.Err = err
		return result
	}
	cwd := strings.TrimSpace(opts.Cwd)
	if cwd == "" {
		cwd = "."
	}
	recorder := &tailRecorder{seenTools: map[string]bool{}}
	idleTimeout := opts.Timeout
	if idleTimeout <= 0 {
		idleTimeout = DefaultIdleTimeout
	}
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	var timedOut atomic.Bool
	var lastActivity atomic.Int64
	var activeInteractions atomic.Int32
	touch := func() { lastActivity.Store(time.Now().UnixNano()) }
	touch()
	// Only a silent gap cancels the turn: every streamed update, tool call and interaction
	// request resets the idle timer, and a pending user interaction pauses it entirely.
	watchStop := make(chan struct{})
	defer close(watchStop)
	go func() {
		interval := idleTimeout / 4
		if interval > 15*time.Second {
			interval = 15 * time.Second
		}
		if interval < 20*time.Millisecond {
			interval = 20 * time.Millisecond
		}
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-watchStop:
				return
			case <-parent.Done():
				return
			case <-ticker.C:
				if activeInteractions.Load() > 0 {
					touch()
					continue
				}
				if time.Since(time.Unix(0, lastActivity.Load())) >= idleTimeout {
					timedOut.Store(true)
					cancel()
					return
				}
			}
		}
	}()

	var client *acp.Client
	var hookMu sync.Mutex
	respond := func(id int, value any) {
		hookMu.Lock()
		defer hookMu.Unlock()
		if client != nil {
			client.Respond(id, value)
		}
	}
	handlers := acp.Handlers{
		OnUpdate: func(update map[string]any, sessionID string) {
			touch()
			switch str(update["sessionUpdate"]) {
			case "agent_message_chunk":
				recorder.appendText(extractChunkText(update["content"]))
			case "tool_call", "tool_call_update":
				recorder.noteTool(update)
			}
			if opts.OnUpdate != nil && recorder.recording() {
				opts.OnUpdate(update, sessionID)
			}
		},
		OnPermission: func(id int, params map[string]any, sessionID string) {
			touch()
			if opts.Interactive == nil || opts.PermissionPolicy == "auto" || opts.PermissionPolicy == "unattended" ||
				(opts.PermissionPolicy == "workspace" && workspaceWritePermission(params)) {
				if optionID := autoAllowOptionID(params); optionID != "" {
					respond(id, map[string]any{"outcome": map[string]any{"outcome": "selected", "optionId": optionID}})
				} else {
					respond(id, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
				}
				return
			}
			activeInteractions.Add(1)
			go func() {
				defer activeInteractions.Add(-1)
				value, err := opts.Interactive(ctx, "permission", params)
				touch()
				if err != nil || value == nil {
					respond(id, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
					return
				}
				respond(id, value)
			}()
		},
		OnCursor: func(id *int, method string, params map[string]any, sessionID string) {
			if id == nil {
				return
			}
			touch()
			if opts.Interactive != nil && (method == "cursor/ask_question" || method == "cursor/create_plan") {
				if opts.PermissionPolicy == "unattended" {
					if value, ok := autoCursorResult(method, params); ok {
						respond(*id, value)
						return
					}
				}
				kind := "ask_question"
				if method == "cursor/create_plan" {
					kind = "plan"
				}
				rid := *id
				activeInteractions.Add(1)
				go func() {
					defer activeInteractions.Add(-1)
					value, err := opts.Interactive(ctx, kind, params)
					touch()
					if err != nil || value == nil {
						respond(rid, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
						return
					}
					respond(rid, value)
				}()
				return
			}
			if value, ok := autoCursorResult(method, params); ok {
				respond(*id, value)
			} else {
				respond(*id, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
			}
		},
	}
	env := make(map[string]string, len(agent.Profile.Env)+len(opts.Env))
	for k, v := range agent.Profile.Env {
		env[k] = v
	}
	for k, v := range opts.Env {
		env[k] = v
	}
	client = acp.New(acp.Launch{
		Command: agent.Command,
		Args:    agent.Args,
		Cwd:     cwd,
		Env:     env,
		Auth:    agent.Profile.Auth,
		Profile: agent.Profile,
	}, handlers)
	if opts.PermissionPolicy == "auto" || opts.PermissionPolicy == "unattended" {
		client.SetPolicy(protocol.AgentPolicy(opts.PermissionPolicy))
	} else if opts.Interactive != nil {
		if opts.PermissionPolicy != "" {
			client.SetPolicy(protocol.PolicyAsk)
		}
	} else {
		client.SetPolicy(protocol.PolicyUnattended)
	}
	client.SetPinnedMode(opts.ModeID)
	if err := client.Start(); err != nil {
		result.Err = err
		return result
	}
	defer client.Stop()
	if err := client.Initialize(); err != nil {
		result.Err = err
		return result
	}
	sessionID := strings.TrimSpace(opts.SessionID)
	if sessionID != "" {
		opened, err := client.UseSession(sessionID)
		if err != nil {
			log.Log("connector agent session load failed, creating a new one: " + err.Error())
			sessionID = ""
		} else if opened.SessionID != "" {
			sessionID = opened.SessionID
		} else if client.GetSessionID() != "" {
			sessionID = client.GetSessionID()
		}
	}
	if sessionID == "" {
		opened, err := client.CreateSession()
		if err != nil {
			result.Err = err
			return result
		}
		result.Created = true
		sessionID = opened.SessionID
		if sessionID == "" {
			sessionID = client.GetSessionID()
		}
	}
	result.SessionID = sessionID
	if strings.TrimSpace(opts.ModelID) != "" {
		if _, err := client.SetModel(opts.ModelID, "model"); err != nil {
			log.Log("connector model not applied: " + err.Error())
		}
	}
	if len(opts.OptionValues) > 0 {
		ids := make([]string, 0, len(opts.OptionValues))
		for configID := range opts.OptionValues {
			ids = append(ids, configID)
		}
		sort.Strings(ids)
		for _, configID := range ids {
			value := opts.OptionValues[configID]
			if configID == "" || value == "" {
				continue
			}
			if err := client.SetConfigOption(configID, value); err != nil {
				log.Log("connector option " + configID + "=" + value + " not applied: " + err.Error())
			}
		}
	}
	recorder.start()
	touch()
	type promptResult struct {
		stop string
		err  error
	}
	done := make(chan promptResult, 1)
	go func() {
		stop, err := client.Prompt(opts.Prompt)
		done <- promptResult{stop: stop, err: err}
	}()
	select {
	case <-ctx.Done():
		client.Cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
		}
		if timedOut.Load() || errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(parent.Err(), context.DeadlineExceeded) {
			result.Err = errors.New("execution timed out")
		} else {
			result.Err = ctx.Err()
		}
	case res := <-done:
		result.StopReason = res.stop
		result.Err = res.err
	}
	result.FinalText = recorder.finalText()
	return result
}
