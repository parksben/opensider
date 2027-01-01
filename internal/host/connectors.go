package host

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/connectors"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/workspace"
)

func (h *Host) ensureConnectorStore() *connectors.Store {
	h.connectorMu.Lock()
	defer h.connectorMu.Unlock()
	if h.connectorStore == nil {
		h.connectorStore = connectors.NewStore()
	}
	return h.connectorStore
}

func (h *Host) initConnectorRuntime() {
	ctx, cancel := context.WithCancel(context.Background())
	h.connectorMu.Lock()
	h.connectorStore = connectors.NewStore()
	h.connectorCtx = ctx
	h.connectorCancel = cancel
	h.connectorDaemonStatus = map[string]any{}
	h.connectorClientConfig = map[string]string{}
	h.connectorMu.Unlock()
	go h.connectorDaemonLoop(ctx)
}

func (h *Host) connectorDaemonLoop(ctx context.Context) {
	lastEnsure := time.Time{}
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}
		client := h.connectorDaemonClient()
		if client == nil {
			// The daemon is the single conversation runtime, so it must be running even when
			// Feishu is not configured. Install/start it best-effort with a short backoff.
			if time.Since(lastEnsure) > 15*time.Second {
				lastEnsure = time.Now()
				if startErr := connectors.EnsureServiceAndDaemon(paths.RuntimeBinaryPath()); startErr != nil {
					log.Log("connectors: ensure daemon failed: " + startErr.Error())
				}
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(3 * time.Second):
				continue
			}
		}
		h.connectorMu.Lock()
		config := map[string]string{}
		for k, v := range h.connectorClientConfig {
			config[k] = v
		}
		var optionValues map[string]string
		if h.connectorMainOptions != nil {
			optionValues = map[string]string{}
			for k, v := range h.connectorMainOptions {
				optionValues[k] = v
			}
		}
		h.connectorMu.Unlock()
		client = h.connectorDaemonClient()
		if client == nil {
			continue
		}
		if config["providerId"] == "" {
			config["providerId"] = h.connectorProviderFallback()
		}
		if len(config) > 0 || optionValues != nil {
			payload := map[string]any{}
			if v := config["providerId"]; v != "" {
				payload["providerId"] = v
			}
			if v := config["modelId"]; v != "" {
				payload["modelId"] = v
			}
			if v := config["cwd"]; v != "" {
				payload["cwd"] = v
			}
			if optionValues != nil {
				payload["optionValues"] = optionValues
			}
			if raw, err := client.CallTimeout(5*time.Second, "feishu.sync", payload); err == nil {
				var data map[string]any
				if json.Unmarshal(raw, &data) == nil {
					if status, ok := data["status"].(map[string]any); ok {
						h.setConnectorDaemonStatus(status)
					}
				}
			}
		} else if raw, err := client.CallTimeout(5*time.Second, "status", nil); err == nil {
			var data map[string]any
			if json.Unmarshal(raw, &data) == nil {
				h.setConnectorDaemonStatus(data)
			}
		}
		h.sendConnectorsState()
		select {
		case <-ctx.Done():
			return
		case <-client.Closed:
		}
		h.connectorMu.Lock()
		if h.connectorDaemon == client {
			h.connectorDaemon = nil
		}
		if h.connectorDaemonChecked == client {
			h.connectorDaemonChecked = nil
		}
		h.connectorMu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

// connectorDaemonClient returns the single shared daemon connection, dialing one when there
// is none. Every broadcast must reach the panel exactly once, so the host must never keep
// more than one IPC client forwarding daemon events. Each connection is verified once
// against the running binary so a daemon left over from a previous release can never keep
// serving requests it does not understand.
func (h *Host) connectorDaemonClient() *connectors.IPCClient {
	h.connectorMu.Lock()
	if client := h.connectorDaemon; client != nil {
		select {
		case <-client.Closed:
			h.connectorDaemon = nil
			if h.connectorDaemonChecked == client {
				h.connectorDaemonChecked = nil
			}
		default:
			checked := h.connectorDaemonChecked == client
			h.connectorMu.Unlock()
			if checked || h.verifyConnectorDaemon(client) {
				return client
			}
			return nil
		}
	}
	h.connectorMu.Unlock()
	dialed, err := connectors.DialIPC()
	if err != nil {
		return nil
	}
	h.connectorMu.Lock()
	if existing := h.connectorDaemon; existing != nil {
		select {
		case <-existing.Closed:
			h.connectorDaemon = nil
			if h.connectorDaemonChecked == existing {
				h.connectorDaemonChecked = nil
			}
		default:
			dialed.Close()
			checked := h.connectorDaemonChecked == existing
			h.connectorMu.Unlock()
			if checked || h.verifyConnectorDaemon(existing) {
				return existing
			}
			return nil
		}
	}
	h.connectorDaemon = dialed
	h.connectorDaemonChecked = nil
	h.connectorMu.Unlock()
	go h.consumeConnectorDaemonEvents(dialed)
	if !h.verifyConnectorDaemon(dialed) {
		return nil
	}
	return dialed
}

func (h *Host) verifyConnectorDaemon(client *connectors.IPCClient) bool {
	if client == nil {
		return false
	}
	raw, err := client.CallTimeout(2*time.Second, "status", nil)
	compatible := false
	if err == nil {
		var status map[string]any
		if json.Unmarshal(raw, &status) == nil {
			compatible = connectors.DaemonStatusCompatible(status, paths.RuntimeBinaryPath())
		}
	}
	if compatible {
		h.connectorMu.Lock()
		if h.connectorDaemon == client {
			h.connectorDaemonChecked = client
		}
		h.connectorMu.Unlock()
		return true
	}
	log.Log("connectors: stale daemon detected; restarting")
	client.Close()
	h.connectorMu.Lock()
	if h.connectorDaemon == client {
		h.connectorDaemon = nil
	}
	if h.connectorDaemonChecked == client {
		h.connectorDaemonChecked = nil
	}
	h.connectorMu.Unlock()
	if err := connectors.EnsureServiceAndDaemon(paths.RuntimeBinaryPath()); err != nil {
		log.Log("connectors: replace stale daemon failed: " + err.Error())
	}
	return false
}

func (h *Host) consumeConnectorDaemonEvents(client *connectors.IPCClient) {
	for {
		select {
		case <-h.connectorCtx.Done():
			return
		case <-client.Closed:
			return
		case event := <-client.Events:
			var payload any
			if len(event.Payload) > 0 {
				_ = json.Unmarshal(event.Payload, &payload)
			}
			if event.Event == "daemon.status" {
				if status, ok := payload.(map[string]any); ok {
					h.setConnectorDaemonStatus(status)
				}
			}
			if event.Event == "agent.usage" {
				h.sendAgents()
			}
			h.send(map[string]any{
				"type":    "connectors.daemonEvent",
				"event":   event.Event,
				"payload": payload,
			})
		}
	}
}

func (h *Host) setConnectorDaemonStatus(status map[string]any) {
	h.connectorMu.Lock()
	h.connectorDaemonStatus = status
	h.connectorMu.Unlock()
}

func (h *Host) connectorProviderFallback() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.currentAgent != nil {
		return strings.TrimSpace(h.currentAgent.Profile.ID)
	}
	return ""
}

func (h *Host) syncConnectorMainConfig(fields map[string]string) {
	h.connectorMu.Lock()
	if h.connectorClientConfig == nil {
		h.connectorClientConfig = map[string]string{}
	}
	for k, v := range fields {
		if v = strings.TrimSpace(v); v != "" {
			h.connectorClientConfig[k] = v
		}
	}
	payload := map[string]any{}
	for _, key := range []string{"providerId", "modelId", "cwd"} {
		if v := h.connectorClientConfig[key]; v != "" {
			payload[key] = v
		}
	}
	if h.connectorMainOptions != nil {
		optionValues := make(map[string]string, len(h.connectorMainOptions))
		for k, v := range h.connectorMainOptions {
			optionValues[k] = v
		}
		payload["optionValues"] = optionValues
	}
	client := h.connectorDaemon
	h.connectorMu.Unlock()
	if client == nil || len(payload) == 0 {
		return
	}
	if _, err := client.CallTimeout(5*time.Second, "feishu.mainConfig", payload); err != nil {
		log.Log("connectors: sync client config failed: " + err.Error())
	}
}

func (h *Host) connectorDaemonCall(command string, payload any, timeout time.Duration) (any, error) {
	client := h.connectorDaemonClient()
	if client == nil {
		// Conversation execution lives in the daemon, so start it on demand regardless of
		// whether Feishu is configured.
		_ = connectors.EnsureServiceAndDaemon(paths.RuntimeBinaryPath())
		client = h.connectorDaemonClient()
	}
	if client == nil {
		return nil, errors.New("connector daemon is not running; enable Feishu first")
	}
	if timeout <= 0 {
		timeout = 20 * time.Second
	}
	raw, err := client.CallTimeout(timeout, command, payload)
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		return nil, nil
	}
	var data any
	if err := json.Unmarshal(raw, &data); err != nil {
		return nil, err
	}
	return data, nil
}

func (h *Host) sendConnectorResult(requestID, command string, data any, err error) {
	msg := map[string]any{
		"type":      "connectors.actionResult",
		"requestId": requestID,
		"command":   command,
		"ok":        err == nil,
	}
	if data != nil {
		msg["data"] = data
	}
	if err != nil {
		msg["error"] = err.Error()
	}
	h.send(msg)
}

func (h *Host) sendConnectorsState() {
	store := h.ensureConnectorStore()
	views, err := store.Views()
	if err != nil {
		views = []connectors.View{}
	}
	state, _ := connectors.LoadFeishuState()
	var queues any
	if snapshot, err := h.connectorDaemonCall("feishu.queuedSnapshot", nil, 3*time.Second); err == nil {
		queues = snapshot
	}
	journals := connectorJournals(state)
	h.connectorMu.Lock()
	onboarding := cloneMap(h.connectorOnboarding)
	daemonStatus := cloneMap(h.connectorDaemonStatus)
	h.connectorMu.Unlock()
	bindings := connectors.SortedBindings(state)
	h.send(map[string]any{
		"type":          "connectors.state",
		"views":         views,
		"secretBackend": store.SecretBackend(),
		"feishu": map[string]any{
			"bindings": bindings,
			"state":    state,
			"enabled":  feishuEnabledConfigured(store),
		},
		"journals":   journals,
		"queues":     queues,
		"onboarding": onboarding,
		"daemon":     daemonStatus,
	})
}

func connectorJournals(state *connectors.FeishuState) map[string][]connectors.JournalEvent {
	journals := map[string][]connectors.JournalEvent{}
	if events, err := connectors.ReadJournal(connectors.FeishuMainSessionID); err == nil && len(events) > 0 {
		journals[connectors.FeishuMainSessionID] = events
	}
	if state != nil {
		for _, binding := range state.Bindings {
			if binding == nil || binding.SessionID == "" {
				continue
			}
			if events, err := connectors.ReadJournal(binding.SessionID); err == nil && len(events) > 0 {
				journals[binding.SessionID] = events
			}
		}
	}
	// Panel-only conversations journal into the same directory; include them so a reopened
	// panel can rebuild history from the authoritative journal. External Feishu group
	// sessions are covered only by their active bindings above; an orphaned
	// feishu-group-* journal must never rebuild a deleted session.
	for _, sessionID := range connectors.JournalSessionIDs() {
		if sessionID == connectors.FeishuMainSessionID || strings.HasPrefix(sessionID, "feishu-group-") {
			continue
		}
		if _, ok := journals[sessionID]; ok {
			continue
		}
		if events, err := connectors.ReadJournal(sessionID); err == nil && len(events) > 0 {
			journals[sessionID] = events
		}
	}
	return journals
}

func feishuEnabledConfigured(store *connectors.Store) bool {
	c, err := store.Get(connectors.IDFeishu)
	return err == nil && c.Enabled && store.IsConfigured(*c)
}

func cloneMap(source map[string]any) map[string]any {
	if source == nil {
		return nil
	}
	out := make(map[string]any, len(source))
	for k, v := range source {
		out[k] = v
	}
	return out
}

func stringMapFromAny(raw any) map[string]string {
	out := map[string]string{}
	m, ok := raw.(map[string]any)
	if !ok {
		return out
	}
	for key, value := range m {
		if s, ok := value.(string); ok {
			out[key] = s
		}
	}
	return out
}

func stringSliceFromAny(raw any) []string {
	arr, ok := raw.([]any)
	if !ok {
		if list, ok := raw.([]string); ok {
			return list
		}
		return nil
	}
	out := make([]string, 0, len(arr))
	for _, item := range arr {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func boolPtrFromAny(raw any) *bool {
	if value, ok := raw.(bool); ok {
		return &value
	}
	return nil
}

func (h *Host) handleConnectorCommand(msg map[string]any) error {
	requestID := str(msg["requestId"])
	command := str(msg["command"])
	payload, _ := msg["payload"].(map[string]any)
	if payload == nil {
		payload = map[string]any{}
	}
	store := h.ensureConnectorStore()
	switch command {
	case "feishu.interactions", "feishu.interactionReply", "feishu.executionConfig":
		data, err := h.connectorDaemonCall(command, payload, 10*time.Second)
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "feishu.panelPrompt":
		// Interrupting a running Feishu turn waits for it to wind down before queueing.
		data, err := h.connectorDaemonCall(command, payload, 25*time.Second)
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "state":
		if data, err := h.connectorDaemonCall("feishu.interactions", nil, 3*time.Second); err == nil {
			h.send(map[string]any{"type": "connectors.daemonEvent", "event": "feishu.interactions", "payload": data})
		}
		h.sendConnectorsState()
		h.sendConnectorResult(requestID, command, nil, nil)
		return nil
	case "save":
		id := str(payload["id"])
		enabled := boolPtrFromAny(payload["enabled"])
		custom, isCustom := payload["custom"].(map[string]any)
		var view connectors.View
		var err error
		toggleOnly := !isCustom && id != "" && enabled != nil &&
			len(stringMapFromAny(payload["config"])) == 0 &&
			len(stringMapFromAny(payload["secrets"])) == 0 &&
			len(stringSliceFromAny(payload["clearSecrets"])) == 0
		if toggleOnly {
			var saved *connectors.Connector
			saved, err = store.SetEnabled(id, *enabled)
			if err == nil && saved != nil {
				view = store.ViewOf(*saved)
			}
		} else if isCustom {
			input := connectors.CustomInput{
				ID:             id,
				Name:           str(custom["name"]),
				Icon:           str(custom["icon"]),
				Description:    str(custom["description"]),
				Instructions:   str(custom["instructions"]),
				CredentialKeys: stringSliceFromAny(custom["credentialKeys"]),
				Secrets:        stringMapFromAny(custom["secrets"]),
				ClearSecrets:   stringSliceFromAny(custom["clearSecrets"]),
				Enabled:        enabled,
			}
			var saved *connectors.Connector
			saved, err = store.SaveCustom(input)
			if err == nil && saved != nil {
				view = store.ViewOf(*saved)
			}
		} else if id == "" {
			err = errors.New("connector id is required")
		} else {
			var saved *connectors.Connector
			saved, err = store.SaveBuiltin(
				id,
				stringMapFromAny(payload["config"]),
				stringMapFromAny(payload["secrets"]),
				stringSliceFromAny(payload["clearSecrets"]),
				enabled,
			)
			if err == nil && saved != nil {
				view = store.ViewOf(*saved)
			}
		}
		if err != nil {
			h.sendConnectorResult(requestID, command, nil, err)
			return nil
		}
		workspace.Ensure()
		if id == connectors.IDFeishu {
			go h.afterFeishuChanged()
		}
		h.sendConnectorsState()
		h.sendConnectorResult(requestID, command, map[string]any{"view": view}, nil)
		return nil
	case "delete":
		id := str(payload["id"])
		if err := store.DeleteCustom(id); err != nil {
			h.sendConnectorResult(requestID, command, nil, err)
			return nil
		}
		workspace.Ensure()
		h.sendConnectorsState()
		h.sendConnectorResult(requestID, command, map[string]any{"deleted": id}, nil)
		return nil
	case "feishu.start":
		mode := str(payload["mode"])
		if mode == "" {
			mode = "managed"
		}
		appID := str(payload["appId"])
		appSecret := str(payload["appSecret"])
		if mode == "manual" && (strings.TrimSpace(appID) == "" || strings.TrimSpace(appSecret) == "") {
			h.sendConnectorResult(requestID, command, nil, errors.New("App ID and App Secret are required"))
			return nil
		}
		h.cancelConnectorOnboarding()
		ctx, cancel := context.WithCancel(context.Background())
		h.connectorMu.Lock()
		h.connectorOnboardingCancel = cancel
		h.connectorMu.Unlock()
		h.setConnectorOnboarding(map[string]any{
			"connector": "feishu",
			"step":      "starting",
			"mode":      mode,
			"updatedAt": time.Now().UnixMilli(),
		})
		go h.runFeishuOnboarding(ctx, mode, appID, appSecret)
		h.sendConnectorResult(requestID, command, map[string]any{"started": true}, nil)
		return nil
	case "feishu.recheck":
		go h.recheckFeishuOnboarding()
		h.sendConnectorResult(requestID, command, map[string]any{"started": true}, nil)
		return nil
	case "feishu.cancel":
		h.cancelConnectorOnboarding()
		status := map[string]any{"connector": "feishu", "step": "cancelled", "updatedAt": time.Now().UnixMilli()}
		h.setConnectorOnboarding(status)
		h.sendConnectorResult(requestID, command, status, nil)
		return nil
	case "meegle.start":
		host := strings.TrimSpace(str(payload["host"]))
		if host == "" {
			host = "project.feishu.cn"
		}
		h.cancelConnectorOnboarding()
		ctx, cancel := context.WithCancel(context.Background())
		h.connectorMu.Lock()
		h.connectorOnboardingCancel = cancel
		h.connectorMu.Unlock()
		h.setConnectorOnboarding(map[string]any{
			"connector": "meegle",
			"step":      "starting",
			"host":      host,
			"updatedAt": time.Now().UnixMilli(),
		})
		go h.runMeegleOnboarding(ctx, host)
		h.sendConnectorResult(requestID, command, map[string]any{"started": true}, nil)
		return nil
	case "meegle.cancel":
		h.cancelConnectorOnboarding()
		status := map[string]any{"connector": "meegle", "step": "cancelled", "updatedAt": time.Now().UnixMilli()}
		h.setConnectorOnboarding(status)
		h.sendConnectorResult(requestID, command, status, nil)
		return nil
	case "clientConfig":
		cwd := strings.TrimSpace(str(payload["cwd"]))
		if cwd == "" {
			cwd = paths.WorkspaceDir()
		}
		h.connectorMu.Lock()
		if h.connectorClientConfig == nil {
			h.connectorClientConfig = map[string]string{}
		}
		// Replace the cached selection wholesale: an empty model must clear the
		// previous value instead of silently reusing the old Agent's model.
		h.connectorClientConfig["providerId"] = strings.TrimSpace(str(payload["providerId"]))
		h.connectorClientConfig["modelId"] = strings.TrimSpace(str(payload["modelId"]))
		h.connectorClientConfig["cwd"] = cwd
		if raw, ok := payload["optionValues"]; ok {
			options := optionValuesFromAny(raw)
			if options == nil {
				options = map[string]string{}
			}
			h.connectorMainOptions = options
		}
		h.connectorMu.Unlock()
		h.syncConnectorMainConfig(nil)
		h.sendConnectorResult(requestID, command, nil, nil)
		return nil
	case "feishu.createGroup":
		data, err := h.connectorDaemonCall("feishu.createGroup", payload, 60*time.Second)
		if err == nil {
			h.sendConnectorsState()
		}
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "feishu.unbind":
		data, err := h.connectorDaemonCall("feishu.unbind", payload, 10*time.Second)
		if err != nil {
			// Fallback: detach the binding in the state file directly when daemon is not running.
			if state, loadErr := connectors.LoadFeishuState(); loadErr == nil {
				chatID := str(payload["chatId"])
				sessionID := str(payload["sessionId"])
				if chatID == "" && sessionID != "" {
					if b := connectors.BindingBySession(state, sessionID); b != nil {
						chatID = b.ChatID
					}
				}
				if chatID != "" {
					if b := connectors.BindingByChat(state, chatID); b != nil {
						journalSessionID := b.SessionID
						connectors.DetachBindingFromSession(state, b)
						if saveErr := connectors.SaveFeishuState(state); saveErr == nil {
							_ = connectors.ClearJournal(journalSessionID)
							data = map[string]any{"binding": b, "detached": true}
							err = nil
						}
					} else if sessionID != "" {
						_ = connectors.ClearJournal(sessionID)
						data = map[string]any{"detached": true}
						err = nil
					}
				} else if sessionID != "" {
					_ = connectors.ClearJournal(sessionID)
					data = map[string]any{"detached": true}
					err = nil
				}
			}
		}
		if err == nil {
			h.sendConnectorsState()
		}
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "feishu.dissolve":
		data, err := h.connectorDaemonCall("feishu.dissolve", payload, 45*time.Second)
		if err == nil {
			h.sendConnectorsState()
		}
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "feishu.respondToAll":
		data, err := h.connectorDaemonCall("feishu.respondToAll", payload, 10*time.Second)
		if err == nil {
			h.sendConnectorsState()
		}
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "feishu.respondToOthers":
		data, err := h.connectorDaemonCall("feishu.respondToOthers", payload, 10*time.Second)
		if err == nil {
			h.sendConnectorsState()
		}
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "feishu.refreshGroups":
		data, err := h.connectorDaemonCall("feishu.refreshGroups", payload, 50*time.Second)
		if err == nil {
			h.sendConnectorsState()
		}
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "feishu.mainPrompt":
		data, err := h.connectorDaemonCall("feishu.mainPrompt", payload, 20*time.Second)
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "feishu.mainRewind":
		data, err := h.connectorDaemonCall("feishu.mainRewind", payload, 45*time.Second)
		if err == nil {
			h.sendConnectorsState()
		}
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	case "feishu.mainCancel":
		// The panel waits for this acknowledgement (waitMs) before clearing its turn state.
		data, err := h.connectorDaemonCall("feishu.mainCancel", payload, 20*time.Second)
		h.sendConnectorResult(requestID, command, data, err)
		return nil
	default:
		h.sendConnectorResult(requestID, command, nil, fmt.Errorf("unknown connector command %q", command))
		return nil
	}
}

func (h *Host) afterFeishuChanged() {
	store := h.ensureConnectorStore()
	c, err := store.Get(connectors.IDFeishu)
	if err == nil && c.Enabled && store.IsConfigured(*c) {
		if err := connectors.EnsureServiceAndDaemon(paths.RuntimeBinaryPath()); err != nil {
			log.Log("connectors: ensure service failed: " + err.Error())
		}
	}
	if raw, err := h.connectorDaemonCall("feishu.reload", nil, 10*time.Second); err == nil {
		_ = raw
	}
	h.syncConnectorMainConfig(nil)
	h.sendConnectorsState()
}

func (h *Host) cancelConnectorOnboarding() {
	h.connectorMu.Lock()
	cancel := h.connectorOnboardingCancel
	h.connectorOnboardingCancel = nil
	h.connectorMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func (h *Host) setConnectorOnboarding(status map[string]any) {
	h.connectorMu.Lock()
	h.connectorOnboarding = status
	h.connectorMu.Unlock()
	h.send(map[string]any{
		"type":       "connectors.onboarding",
		"onboarding": status,
	})
}

func (h *Host) updateConnectorOnboarding(updates map[string]any) {
	h.connectorMu.Lock()
	if h.connectorOnboarding == nil {
		h.connectorOnboarding = map[string]any{}
	}
	for k, v := range updates {
		h.connectorOnboarding[k] = v
	}
	if _, ok := h.connectorOnboarding["updatedAt"]; !ok {
		h.connectorOnboarding["updatedAt"] = time.Now().UnixMilli()
	} else {
		h.connectorOnboarding["updatedAt"] = time.Now().UnixMilli()
	}
	status := cloneMap(h.connectorOnboarding)
	h.connectorMu.Unlock()
	h.send(map[string]any{
		"type":       "connectors.onboarding",
		"onboarding": status,
	})
}

func (h *Host) failConnectorOnboarding(connector, message string) {
	h.updateConnectorOnboarding(map[string]any{
		"connector": connector,
		"step":      "error",
		"error":     message,
	})
	h.sendConnectorsState()
}

func (h *Host) runFeishuOnboarding(ctx context.Context, mode, appID, appSecret string) {
	store := h.ensureConnectorStore()
	if _, err := connectors.EnsureLarkCLI(true); err != nil {
		h.failConnectorOnboarding("feishu", err.Error())
		return
	}
	profile := ""
	permissionLink := ""
	switch mode {
	case "manual":
		appID = strings.TrimSpace(appID)
		profile = connectors.FeishuProfileForAppID(appID)
		permissionLink = connectors.FeishuLauncherURL(appID)
		h.updateConnectorOnboarding(map[string]any{
			"connector": "feishu",
			"step":      "configuring",
			"mode":      mode,
			"appId":     appID,
		})
		if err := connectors.ConfigureManual(profile, appID, appSecret); err != nil {
			h.failConnectorOnboarding("feishu", err.Error())
			return
		}
		if _, err := store.SaveBuiltin(connectors.IDFeishu, map[string]string{
			"profile":        profile,
			"appId":          appID,
			"authMode":       "manual",
			"permissionLink": permissionLink,
		}, map[string]string{"appSecret": appSecret}, nil, nil); err != nil {
			h.failConnectorOnboarding("feishu", err.Error())
			return
		}
	default:
		mode = "managed"
		profile = connectors.NewFeishuProfileName()
		h.updateConnectorOnboarding(map[string]any{
			"connector": "feishu",
			"step":      "creating",
			"mode":      mode,
		})
		createdAppID, err := connectors.StartManagedConfigInit(profile, func(url string) {
			h.updateConnectorOnboarding(map[string]any{
				"connector":   "feishu",
				"step":        "creating",
				"mode":        mode,
				"creationUrl": url,
			})
		})
		if err != nil {
			h.failConnectorOnboarding("feishu", err.Error())
			return
		}
		appID = createdAppID
		permissionLink = connectors.FeishuLauncherURL(appID)
		if _, err := store.SaveBuiltin(connectors.IDFeishu, map[string]string{
			"profile":        profile,
			"appId":          appID,
			"authMode":       "managed",
			"permissionLink": permissionLink,
		}, nil, nil, nil); err != nil {
			h.failConnectorOnboarding("feishu", err.Error())
			return
		}
	}
	if err := ctx.Err(); err != nil {
		return
	}
	auth, err := connectors.StartAuth(profile)
	if err != nil {
		h.failConnectorOnboarding("feishu", err.Error())
		return
	}
	h.updateConnectorOnboarding(map[string]any{
		"connector":      "feishu",
		"step":           "authorize",
		"mode":           mode,
		"appId":          appID,
		"profile":        profile,
		"permissionLink": permissionLink,
		"authUrl":        auth.VerifyURL,
		"userCode":       auth.UserCode,
		"manual":         mode == "manual",
	})
	waitDone := make(chan error, 1)
	go func() {
		waitDone <- connectors.WaitAuth(profile, auth.DeviceCode, 10*time.Minute)
	}()
	select {
	case <-ctx.Done():
		return
	case err := <-waitDone:
		if err != nil {
			h.failConnectorOnboarding("feishu", err.Error())
			return
		}
	}
	h.finishFeishuAuthorization(ctx, mode, profile, appID, permissionLink, mode == "managed")
}

func (h *Host) recheckFeishuOnboarding() {
	store := h.ensureConnectorStore()
	c, err := store.Get(connectors.IDFeishu)
	if err != nil {
		h.failConnectorOnboarding("feishu", err.Error())
		return
	}
	profile := strings.TrimSpace(c.Config["profile"])
	appID := strings.TrimSpace(c.Config["appId"])
	mode := c.Config["authMode"]
	if mode == "" {
		mode = "managed"
	}
	permissionLink := c.Config["permissionLink"]
	if appID != "" {
		permissionLink = connectors.FeishuLauncherURL(appID)
	}
	h.updateConnectorOnboarding(map[string]any{
		"connector": "feishu",
		"step":      "verifying",
		"mode":      mode,
		"appId":     appID,
	})
	brand := mode == "managed" && strings.TrimSpace(c.Config["branded"]) != "1"
	h.finishFeishuAuthorization(context.Background(), mode, profile, appID, permissionLink, brand)
}

func (h *Host) finishFeishuAuthorization(ctx context.Context, mode, profile, appID, permissionLink string, brand bool) {
	if ctx.Err() != nil {
		return
	}
	store := h.ensureConnectorStore()
	if strings.TrimSpace(appID) != "" {
		permissionLink = connectors.FeishuLauncherURL(appID)
	}
	info, err := connectors.AuthStatus(profile, true)
	if err != nil {
		h.failConnectorOnboarding("feishu", err.Error())
		return
	}
	if !info.IsAuthorized() {
		h.updateConnectorOnboarding(map[string]any{
			"connector":      "feishu",
			"step":           "authorize",
			"mode":           mode,
			"appId":          appID,
			"profile":        profile,
			"permissionLink": permissionLink,
			"error":          "Feishu account is not authorized yet",
		})
		return
	}
	if strings.TrimSpace(info.UserOpenID) == "" {
		h.failConnectorOnboarding("feishu", "Feishu authorization succeeded but user open_id was missing")
		return
	}
	warnings, branded := connectors.AutoConfigureFeishuApp(profile, appID, brand)
	failures := connectors.CheckEventSubscriptions(profile)
	for key, msg := range connectors.CheckFeishuScopes(profile) {
		if _, exists := failures[key]; !exists {
			failures[key] = msg
		}
	}
	if len(failures) > 0 {
		details := make([]string, 0, len(failures))
		for key, msg := range failures {
			details = append(details, key+": "+msg)
		}
		partial := map[string]string{
			"profile":        profile,
			"appId":          appID,
			"authMode":       mode,
			"permissionLink": permissionLink,
			"ownerOpenId":    info.UserOpenID,
			"ownerName":      info.UserName,
			"permissionsOk":  "0",
		}
		if branded {
			partial["branded"] = "1"
		}
		if _, err := store.SaveBuiltin(connectors.IDFeishu, partial, nil, nil, nil); err != nil {
			log.Log("connectors: save partial Feishu config failed: " + err.Error())
		}
		status := map[string]any{
			"connector":        "feishu",
			"step":             "permissions",
			"mode":             mode,
			"appId":            appID,
			"profile":          profile,
			"permissionLink":   permissionLink,
			"permissionsError": strings.Join(details, "\n"),
			"manual":           mode == "manual",
		}
		if len(warnings) > 0 {
			status["warnings"] = warnings
		}
		h.updateConnectorOnboarding(status)
		h.sendConnectorsState()
		return
	}
	enabledTrue := true
	fields := map[string]string{
		"profile":        profile,
		"appId":          appID,
		"authMode":       mode,
		"permissionLink": permissionLink,
		"ownerOpenId":    info.UserOpenID,
		"ownerName":      info.UserName,
		"permissionsOk":  "1",
		"authorized":     "1",
	}
	if branded {
		fields["branded"] = "1"
	}
	if _, err := store.SaveBuiltin(connectors.IDFeishu, fields, nil, nil, &enabledTrue); err != nil {
		h.failConnectorOnboarding("feishu", err.Error())
		return
	}
	workspace.Ensure()
	daemonWarning := ""
	if err := connectors.EnsureServiceAndDaemon(paths.RuntimeBinaryPath()); err != nil {
		daemonWarning = err.Error()
		log.Log("connectors: ensure service failed: " + err.Error())
	}
	go h.afterFeishuChanged()
	doneStatus := map[string]any{
		"connector":      "feishu",
		"step":           "done",
		"mode":           mode,
		"appId":          appID,
		"profile":        profile,
		"permissionLink": permissionLink,
		"ownerName":      info.UserName,
		"daemonWarning":  daemonWarning,
	}
	if len(warnings) > 0 {
		doneStatus["warnings"] = warnings
	}
	h.updateConnectorOnboarding(doneStatus)
	h.sendConnectorsState()
}

func (h *Host) runMeegleOnboarding(ctx context.Context, hostName string) {
	store := h.ensureConnectorStore()
	if _, err := connectors.EnsureMeegleCLI(true); err != nil {
		h.failConnectorOnboarding("meegle", err.Error())
		return
	}
	profile := connectors.MeegleProfileForHost(hostName)
	h.updateConnectorOnboarding(map[string]any{
		"connector": "meegle",
		"step":      "configuring",
		"host":      hostName,
		"profile":   profile,
	})
	if err := connectors.EnsureMeegleProfile(hostName, profile); err != nil {
		h.failConnectorOnboarding("meegle", err.Error())
		return
	}
	if ctx.Err() != nil {
		return
	}
	auth, err := connectors.StartMeegleAuth(profile, hostName)
	if err != nil {
		h.failConnectorOnboarding("meegle", err.Error())
		return
	}
	h.updateConnectorOnboarding(map[string]any{
		"connector": "meegle",
		"step":      "authorize",
		"host":      hostName,
		"profile":   profile,
		"authUrl":   auth.VerifyURL,
		"userCode":  auth.UserCode,
	})
	waitDone := make(chan error, 1)
	go func() { waitDone <- connectors.WaitMeegleAuth(profile, auth) }()
	select {
	case <-ctx.Done():
		return
	case err := <-waitDone:
		if err != nil {
			h.failConnectorOnboarding("meegle", err.Error())
			return
		}
	}
	status, err := connectors.GetMeegleAuthStatus(profile)
	if err != nil {
		h.failConnectorOnboarding("meegle", err.Error())
		return
	}
	if !status.Authenticated {
		h.failConnectorOnboarding("meegle", "Meegle authorization did not complete")
		return
	}
	enabledTrue := true
	if _, err := store.SaveBuiltin(connectors.IDMeegle, map[string]string{
		"host":          hostName,
		"profile":       profile,
		"authenticated": "1",
	}, nil, nil, &enabledTrue); err != nil {
		h.failConnectorOnboarding("meegle", err.Error())
		return
	}
	workspace.Ensure()
	h.updateConnectorOnboarding(map[string]any{
		"connector": "meegle",
		"step":      "done",
		"host":      hostName,
		"profile":   profile,
	})
	h.sendConnectorsState()
}

func (h *Host) connectorPromptPreamble(runtime *acpRuntime, localSessionID string) string {
	h.mu.Lock()
	providerID := runtimeProviderID(runtime, h.activeProvider)
	p := h.stateForLocked(providerID)
	driverName := ""
	modelName := ""
	if p != nil {
		if p.agent != nil {
			driverName = p.agent.Profile.Name
		}
		modelName = p.catalog.CurrentID
	} else {
		if h.currentAgent != nil {
			driverName = h.currentAgent.Profile.Name
		}
		modelName = h.catalog.CurrentID
	}
	if strings.EqualFold(modelName, "auto") {
		modelName = ""
	}
	h.mu.Unlock()
	preamble := strings.TrimSpace(connectors.PromptPreamble(paths.RuntimeBinaryPath(), driverName, modelName))
	if extra := sessionPromptPreamble(); extra != "" {
		if preamble != "" {
			preamble += "\n\n"
		}
		preamble += extra
	}
	if cfg := h.sessionConfigPromptPreamble(localSessionID); cfg != "" {
		if preamble != "" {
			preamble += "\n\n"
		}
		preamble += cfg
	}
	if preamble == "" {
		return ""
	}
	return preamble + "\n\n"
}

func randomHex(n int) string {
	buf := make([]byte, n)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}
