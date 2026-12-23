package host

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/acp"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/models"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/protocol"
)

const titleTimeout = 30 * time.Second

// Keep a couple of title requests in flight without spawning unbounded helper processes.
var titleSlots = make(chan struct{}, 2)

func titleTimeoutLimit() time.Duration {
	if raw := strings.TrimSpace(os.Getenv("OPENSIDER_TITLE_TIMEOUT_MS")); raw != "" {
		if ms, err := strconv.Atoi(raw); err == nil && ms > 0 {
			return time.Duration(ms) * time.Millisecond
		}
	}
	return titleTimeout
}

type titleCollector struct {
	mu     sync.Mutex
	buffer strings.Builder
}

func (c *titleCollector) handle(update map[string]any) {
	switch str(update["sessionUpdate"]) {
	case "tool_call", "tool_call_update":
		c.mu.Lock()
		c.buffer.Reset()
		c.mu.Unlock()
	case "agent_message_chunk":
		var text string
		switch content := update["content"].(type) {
		case string:
			text = content
		case map[string]any:
			text, _ = content["text"].(string)
		}
		if text == "" {
			return
		}
		c.mu.Lock()
		c.buffer.WriteString(text)
		c.mu.Unlock()
	}
}

func (c *titleCollector) text() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.buffer.String()
}

func (h *Host) handleTitleGenerate(msg map[string]any) {
	requestID := str(msg["requestId"])
	if requestID == "" {
		return
	}
	prompt := strings.TrimSpace(str(msg["prompt"]))
	if prompt == "" {
		h.sendTitleResult(requestID, "", "empty title prompt")
		return
	}
	go func() {
		title, err := h.generateTitle(prompt)
		if err != nil {
			log.Log("title generation failed: " + err.Error())
			h.sendTitleResult(requestID, "", err.Error())
			return
		}
		h.sendTitleResult(requestID, title, "")
	}()
}

func (h *Host) sendTitleResult(requestID, title, errText string) {
	msg := map[string]any{"type": "title.generated", "requestId": requestID}
	if title != "" {
		msg["title"] = title
	}
	if errText != "" {
		msg["error"] = errText
	}
	h.send(msg)
}

// generateTitle asks the current Agent for a title in a one-shot ACP client.
// It never joins h.runtimes or emits session updates, so the title request cannot
// enter the chat transcript or disturb an active chat session.
func (h *Host) generateTitle(prompt string) (string, error) {
	prompt = strings.TrimSpace(prompt)
	if prompt == "" {
		return "", errors.New("empty title prompt")
	}
	wait := time.NewTimer(titleTimeoutLimit())
	defer wait.Stop()
	select {
	case titleSlots <- struct{}{}:
	case <-wait.C:
		return "", errors.New("title generation is busy")
	}
	defer func() { <-titleSlots }()

	h.mu.Lock()
	agent := h.currentAgent
	modelID := h.catalog.CurrentID
	configID := h.catalog.ModelConfigID
	h.mu.Unlock()
	if agent == nil {
		return "", errors.New("agent is not ready")
	}

	var collected titleCollector
	var client *acp.Client
	client = acp.New(acp.Launch{
		Command: agent.Command,
		Args:    agent.Args,
		Cwd:     paths.WorkspaceDir(),
		Env:     agent.Profile.Env,
		Auth:    agent.Profile.Auth,
		Profile: agent.Profile,
	}, acp.Handlers{
		OnUpdate: func(update map[string]any, sessionID string) {
			collected.handle(update)
		},
		OnPermission: func(id int, params map[string]any, sessionID string) {
			if client != nil {
				client.Respond(id, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
			}
		},
		OnCursor: func(id *int, method string, params map[string]any, sessionID string) {
			if id != nil && client != nil {
				client.Respond(*id, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}})
			}
		},
	})
	client.SetPolicy(protocol.PolicyAsk)
	if err := client.Start(); err != nil {
		return "", err
	}
	defer client.Stop()

	done := make(chan struct{})
	var doneOnce sync.Once
	finish := func() {
		doneOnce.Do(func() { close(done) })
	}
	timer := time.AfterFunc(titleTimeoutLimit(), func() {
		log.Log("title generation timed out")
		client.Cancel()
		time.AfterFunc(2*time.Second, func() {
			select {
			case <-done:
			default:
				client.Stop()
			}
		})
	})
	defer func() {
		timer.Stop()
		finish()
	}()

	if err := client.Initialize(); err != nil {
		return "", err
	}
	if _, err := client.CreateSession(); err != nil {
		return "", err
	}
	if !models.IsUnsetModel(modelID) {
		if _, err := client.SetModel(modelID, configID); err != nil {
			log.Log("title model " + modelID + " not applied: " + err.Error())
		}
	}
	if _, err := client.Prompt(prompt); err != nil {
		return "", err
	}
	title := strings.TrimSpace(collected.text())
	if title == "" {
		return "", errors.New("empty title response")
	}
	return title, nil
}
