package connectors

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/protocol"
	"github.com/parksben/opensider/internal/sessionctl"
	"github.com/parksben/opensider/internal/version"
)

var errDaemonAlreadyRunning = errors.New("connector daemon already running")

type chatTask struct {
	HistoryRevision  int64
	OptionValues     map[string]string
	Kind             string // main | group
	ChatID           string
	ReplyChatID      string
	UserID           string
	SessionID        string
	ChatName         string
	MessageID        string
	ReplyToMessage   bool
	UserText         string
	PromptText       string
	AlreadyJournaled bool
	Attachments      []JournalAttachment
	Media            []mediaRef
	SenderID         string
	SenderName       string
	Profile          string
	ProviderID       string
	ModelID          string
	Cwd              string
	ReactionID       string
	reactionDone     chan struct{}
	UseReaction      bool
	Allowed          map[string]bool
	Origin           string
	PanelOrigin      bool
	Channel          bool
	Policy           string
	ModeID           string
	AvailableModes   []string
}

type chatQueue struct {
	mu       sync.Mutex
	running  bool
	draining bool
	hold     int
	items    []*chatTask
}

type activeChatTask struct {
	cancel     context.CancelFunc
	done       chan struct{}
	silent     bool
	superseded bool
	key        string
	sessionID  string
	messageID  string
	startedAt  time.Time
}

type Daemon struct {
	store  *Store
	server *IPCServer
	ctx    context.Context
	cancel context.CancelFunc

	mu             sync.Mutex
	profile        string
	feishuEnabled  bool
	consumerCancel context.CancelFunc
	consumerDone   chan struct{}
	ready          map[string]bool
	statusErr      string
	bot            BotIdentity
	startedAt      time.Time

	groupMu  sync.Mutex
	queuesMu sync.Mutex
	queues   map[string]*chatQueue

	commandTrailMu sync.Mutex
	commandTrail   map[string][]commandTrailEntry

	mainMu   sync.Mutex
	activeMu sync.Mutex
	active   map[string]*activeChatTask

	pendingMu         sync.Mutex
	pending           map[string]*pendingInteraction
	pendingByMessage  map[string]string
	interactionStates map[string]map[string]any

	lockRelease        func()
	groupPollEvery     time.Duration
	sessionControlRoot string
}

func NewDaemon() *Daemon {
	ctx, cancel := context.WithCancel(context.Background())
	return &Daemon{
		store:            NewStore(),
		ctx:              ctx,
		cancel:           cancel,
		ready:            map[string]bool{},
		queues:           map[string]*chatQueue{},
		active:           map[string]*activeChatTask{},
		commandTrail:     map[string][]commandTrailEntry{},
		pending:          map[string]*pendingInteraction{},
		pendingByMessage: map[string]string{},
		startedAt:        time.Now(),
		groupPollEvery:   30 * time.Second,
	}
}

func RunDaemon() int {
	release, err := acquireDaemonLock()
	if err != nil {
		if errors.Is(err, errDaemonAlreadyRunning) {
			return 0
		}
		fmt.Fprintln(os.Stderr, "connectors daemon:", err)
		return 1
	}
	d := NewDaemon()
	d.lockRelease = release
	defer release()
	cleanupStaleConsumerProcesses()
	d.sessionControlRoot = connectorSessionControlDir()
	if err := sessionctl.WatchAt(d.ctx, d.sessionControlRoot, func(cmd sessionctl.Command) {
		go d.handleSessionControlCommand(cmd)
	}); err != nil {
		log.Log("connectors: watch session control failed: " + err.Error())
	}
	server, err := StartIPCServer(d.handleIPC)
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors daemon:", err)
		return 1
	}
	d.server = server
	d.restartFeishu()
	d.broadcastStatus()
	go d.queueWatchdog(d.ctx)
	var parentExit <-chan struct{}
	if raw := strings.TrimSpace(os.Getenv("OPENSIDER_DAEMON_PARENT_PID")); raw != "" {
		var parentPID int
		if _, err := fmt.Sscanf(raw, "%d", &parentPID); err == nil && parentPID > 0 {
			ch := make(chan struct{})
			parentExit = ch
			go func() {
				ticker := time.NewTicker(time.Second)
				defer ticker.Stop()
				for {
					select {
					case <-d.ctx.Done():
						return
					case <-ticker.C:
						if !processAlive(parentPID) {
							close(ch)
							return
						}
					}
				}
			}()
		}
	}
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	select {
	case <-sigCh:
	case <-parentExit:
	}
	d.cancel()
	d.stopFeishuConsumers()
	d.cleanupPending()
	server.Close()
	return 0
}

func acquireDaemonLock() (func(), error) {
	if err := os.MkdirAll(paths.ConnectorsDir(), 0o700); err != nil {
		return nil, err
	}
	lockPath := paths.ConnectorDaemonLockPath()
	for attempt := 0; attempt < 2; attempt++ {
		file, err := os.OpenFile(lockPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err == nil {
			_, _ = fmt.Fprintf(file, "%d\n", os.Getpid())
			_ = file.Close()
			return func() { _ = os.Remove(lockPath) }, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return nil, err
		}
		raw, readErr := os.ReadFile(lockPath)
		if readErr == nil {
			var pid int
			_, _ = fmt.Sscanf(strings.TrimSpace(string(raw)), "%d", &pid)
			if pid > 0 && processAlive(pid) {
				return nil, errDaemonAlreadyRunning
			}
		}
		_ = os.Remove(lockPath)
	}
	return nil, errors.New("could not acquire daemon lock")
}

func processAlive(pid int) bool {
	proc, err := os.FindProcess(pid)
	if err != nil {
		return false
	}
	err = proc.Signal(syscall.Signal(0))
	if err == nil {
		return true
	}
	return errors.Is(err, syscall.EPERM)
}

func (d *Daemon) stopFeishuConsumers() {
	d.mu.Lock()
	cancel := d.consumerCancel
	done := d.consumerDone
	d.consumerCancel = nil
	d.consumerDone = nil
	d.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if done != nil {
		select {
		case <-done:
		case <-time.After(6 * time.Second):
		}
	}
}

func (d *Daemon) restartFeishu() {
	d.stopFeishuConsumers()
	d.mu.Lock()
	d.ready = map[string]bool{}
	d.statusErr = ""
	d.mu.Unlock()
	d.cleanupPending()

	connector, err := d.store.Get(IDFeishu)
	enabled := err == nil && connector != nil && connector.Enabled && d.store.IsConfigured(*connector)
	profile := ""
	if enabled {
		profile = strings.TrimSpace(connector.Config["profile"])
	}
	ctx, cancel := context.WithCancel(d.ctx)
	done := make(chan struct{})
	d.mu.Lock()
	d.profile = profile
	d.feishuEnabled = enabled
	if !enabled || profile == "" {
		d.mu.Unlock()
		cancel()
		close(done)
		return
	}
	d.consumerCancel = cancel
	d.consumerDone = done
	d.mu.Unlock()

	d.groupMu.Lock()
	if state, loadErr := LoadFeishuState(); loadErr == nil && d.repairExternalBindingsLocked(state) {
		if saveErr := SaveFeishuState(state); saveErr != nil {
			log.Log("connectors: save repaired bindings failed: " + saveErr.Error())
		} else {
			d.broadcastEvent("feishu.bindings", map[string]any{"bindings": bindingsSlice(state)})
		}
	}
	d.groupMu.Unlock()

	// Resolve bot identity best-effort for mention matching.
	go func() {
		if info, err := GetBotInfo(profile); err == nil {
			d.mu.Lock()
			d.bot = info
			d.mu.Unlock()
		} else {
			log.Log("connectors: bot info failed: " + err.Error())
		}
		d.broadcastStatus()
	}()
	keys := append(append([]string(nil), FeishuRequiredEvents...), FeishuCardCallback)
	var consumers sync.WaitGroup
	for _, key := range keys {
		key := key
		consumers.Add(1)
		go func() {
			defer consumers.Done()
			d.consumerLoop(ctx, profile, key)
		}()
	}
	go func() {
		consumers.Wait()
		close(done)
	}()
	go d.groupPollLoop(ctx, profile)
	go d.ensureMainWelcome(ctx, profile)
}

func (d *Daemon) statusPayload() map[string]any {
	d.mu.Lock()
	defer d.mu.Unlock()
	ready := map[string]bool{}
	for k, v := range d.ready {
		ready[k] = v
	}
	return map[string]any{
		"running":   true,
		"version":   version.Display(),
		"startedAt": d.startedAt.UnixMilli(),
		"feishu": map[string]any{
			"enabled":    d.feishuEnabled,
			"configured": d.profile != "",
			"profile":    d.profile,
			"ready":      ready,
			"error":      d.statusErr,
			"botOpenId":  d.bot.OpenID,
			"botName":    d.bot.Name,
			"botAppId":   d.bot.AppID,
		},
	}
}

func (d *Daemon) broadcastStatus() {
	if d.server != nil {
		d.server.Broadcast("daemon.status", d.statusPayload())
	}
}

func (d *Daemon) setConsumerReady(key string, ready bool, errMsg string) {
	d.mu.Lock()
	d.ready[key] = ready
	if ready {
		d.statusErr = ""
	} else if errMsg != "" {
		d.statusErr = errMsg
	}
	d.mu.Unlock()
	d.broadcastStatus()
}

func (d *Daemon) consumerLoop(ctx context.Context, profile, key string) {
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}
		err := d.runConsumer(ctx, profile, key)
		if ctx.Err() != nil {
			return
		}
		d.setConsumerReady(key, false, errString(err))
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func (d *Daemon) runConsumer(ctx context.Context, profile, key string) error {
	binary, err := resolveLarkCLI()
	if err != nil {
		return err
	}
	args := []string{"--profile", profile, "event", "consume", key, "--as", "bot", "--timeout", "7200s"}
	cmd := exec.Command(binary, args...)
	cmd.Env = mergedEnv(larkEnv(nil))
	prepareConsumerProcess(cmd)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	pid := cmd.Process.Pid
	registerConsumerProcess(pid, profile)
	defer unregisterConsumerProcess(pid)
	exited := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = stdin.Close()
			terminateConsumerProcess(pid)
			select {
			case <-exited:
			case <-time.After(800 * time.Millisecond):
				killConsumerProcess(pid)
			}
		case <-exited:
		}
	}()
	ready := make(chan struct{})
	var readyOnce sync.Once
	go func() {
		scanner := bufio.NewScanner(stderr)
		scanner.Buffer(make([]byte, 0, 32*1024), 1<<20)
		for scanner.Scan() {
			line := scanner.Text()
			if strings.Contains(line, "[event] ready") {
				readyOnce.Do(func() { close(ready) })
				d.setConsumerReady(key, true, "")
			}
		}
	}()
	go func() {
		scanner := bufio.NewScanner(stdout)
		scanner.Buffer(make([]byte, 0, 64*1024), 4<<20)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" {
				continue
			}
			var event map[string]any
			if err := json.Unmarshal([]byte(line), &event); err != nil {
				continue
			}
			normalized := normalizeEvent(event)
			switch key {
			case "im.message.receive_v1":
				d.handleMessageEvent(normalized)
			case "im.chat.member.user.added_v1", "im.chat.member.user.deleted_v1":
				d.handleMemberEvent(normalized)
			case FeishuCardCallback:
				d.handleCardActionEvent(normalized)
			}
		}
	}()
	waitErr := cmd.Wait()
	close(exited)
	killConsumerProcess(pid)
	if ctx.Err() != nil {
		return nil
	}
	select {
	case <-ready:
	default:
		if waitErr != nil {
			return waitErr
		}
	}
	return waitErr
}

func normalizeEvent(event map[string]any) map[string]any {
	out := map[string]any{}
	if nested, ok := event["event"].(map[string]any); ok {
		for k, v := range nested {
			out[k] = v
		}
	}
	for k, v := range event {
		if k == "event" {
			continue
		}
		if _, exists := out[k]; !exists {
			out[k] = v
		}
	}
	return out
}

func (d *Daemon) handleIPC(req IPCMessage) IPCMessage {
	if req.Type == "ping" {
		return IPCMessage{OK: true}
	}
	switch req.Event {
	case "feishu.panelPrompt":
		var payload PanelConversationRequest
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		data, err := d.submitPanelConversation(payload)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(data)}
	case "feishu.executionConfig":
		var payload struct {
			SessionID      string   `json:"sessionId"`
			ModeID         string   `json:"modeId"`
			Policy         string   `json:"policy"`
			AvailableModes []string `json:"availableModes"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		sessionID := strings.TrimSpace(payload.SessionID)
		modeID := strings.TrimSpace(payload.ModeID)
		policy := strings.TrimSpace(payload.Policy)
		if policy != "" {
			normalized, valid := protocol.NormalizeAgentPolicy(policy)
			if !valid {
				return IPCMessage{Error: fmt.Sprintf("invalid permission %q", policy)}
			}
			policy = string(normalized)
		}
		modes := cloneStringSlice(payload.AvailableModes)
		changed := false
		d.groupMu.Lock()
		state, err := LoadFeishuState()
		if err == nil && state != nil {
			if sessionID == FeishuMainSessionID {
				if modeID != "" && state.MainModeID != modeID {
					state.MainModeID = modeID
					changed = true
				}
				if policy != "" && state.MainPolicy != policy {
					state.MainPolicy = policy
					changed = true
				}
				if len(modes) > 0 && !sameStringSlice(state.MainAvailableModes, modes) {
					state.MainAvailableModes = modes
					changed = true
				}
			} else if binding := BindingBySession(state, sessionID); binding != nil {
				if modeID != "" && binding.ModeID != modeID {
					binding.ModeID = modeID
					changed = true
				}
				if policy != "" && binding.Policy != policy {
					binding.Policy = policy
					changed = true
				}
				if len(modes) > 0 && !sameStringSlice(binding.AvailableModes, modes) {
					binding.AvailableModes = modes
					changed = true
				}
				if changed {
					binding.UpdatedAt = time.Now().UnixMilli()
				}
			} else if sessionID != "" {
				if state.PanelConfigs == nil {
					state.PanelConfigs = map[string]*PanelSessionConfig{}
				}
				panel := state.PanelConfigs[sessionID]
				if panel == nil && (modeID != "" || policy != "" || len(modes) > 0) {
					panel = &PanelSessionConfig{SessionID: sessionID}
					state.PanelConfigs[sessionID] = panel
				}
				if panel != nil {
					if modeID != "" && panel.ModeID != modeID {
						panel.ModeID = modeID
						changed = true
					}
					if policy != "" && panel.Policy != policy {
						panel.Policy = policy
						changed = true
					}
					if len(modes) > 0 && !sameStringSlice(panel.AvailableModes, modes) {
						panel.AvailableModes = modes
						changed = true
					}
					if changed {
						panel.UpdatedAt = time.Now().UnixMilli()
					}
				}
			}
			if changed {
				err = SaveFeishuState(state)
			}
		}
		d.groupMu.Unlock()
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		if changed {
			payloadOut := map[string]any{"sessionId": sessionID, "modeId": modeID, "policy": policy}
			if len(modes) > 0 {
				payloadOut["availableModes"] = modes
			}
			d.broadcastEvent("feishu.executionConfig", payloadOut)
			d.applyQueuedSessionExecution(sessionID, modeID, policy)
		}
		return IPCMessage{OK: true}
	case "feishu.hostInteraction":
		var payload struct {
			SessionID string         `json:"sessionId"`
			Kind      string         `json:"kind"`
			Params    map[string]any `json:"params"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		state, err := LoadFeishuState()
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		binding := BindingBySession(state, payload.SessionID)
		if binding == nil {
			return IPCMessage{Error: "session has no Feishu binding"}
		}
		_, profile, err := d.feishuConnector()
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		ctx, cancel := context.WithTimeout(d.ctx, interactionTTL)
		defer cancel()
		value, err := d.makeInteractionHook(profile, binding.ChatID, "", payload.SessionID, map[string]bool{state.OwnerOpenID: true})(ctx, payload.Kind, payload.Params)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(value)}
	case "feishu.interactions":
		return IPCMessage{OK: true, Data: encodeData(d.interactionSnapshots())}
	case "feishu.interactionReply":
		var payload struct {
			ID        string         `json:"id"`
			SessionID string         `json:"sessionId"`
			Action    string         `json:"action"`
			OptionID  string         `json:"optionId"`
			Form      map[string]any `json:"form"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{OK: false, Error: err.Error()}
		}
		d.pendingMu.Lock()
		pending := d.pending[payload.ID]
		d.pendingMu.Unlock()
		if pending == nil {
			return IPCMessage{OK: true, Data: encodeData(d.interactionSnapshots())}
		}
		if pending.SessionID != payload.SessionID {
			return IPCMessage{OK: false, Error: "interaction session mismatch"}
		}
		if time.Now().After(pending.ExpiresAt) {
			d.resolveInteraction(pending, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}, "已过期", "")
		} else {
			value, summary, ok := buildInteractionResponse(pending, CardAction{Action: payload.Action, OptionID: payload.OptionID, Form: payload.Form})
			if !ok {
				return IPCMessage{OK: false, Error: "invalid interaction response"}
			}
			d.resolveInteraction(pending, value, summary, "")
		}
		return IPCMessage{OK: true, Data: encodeData(d.interactionSnapshots())}
	case "status":
		return IPCMessage{OK: true, Data: encodeData(d.statusPayload())}
	case "feishu.reload":
		d.restartFeishu()
		d.broadcastStatus()
		return IPCMessage{OK: true, Data: encodeData(d.statusPayload())}
	case "feishu.resolveCommandSession":
		var payload struct {
			CommandID string `json:"commandId"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(map[string]any{
			"sessionId": d.resolveCommandSession(payload.CommandID),
		})}
	case "feishu.sync":
		var payload struct {
			OwnerOpenID  string            `json:"ownerOpenId"`
			OwnerName    string            `json:"ownerName"`
			ProviderID   string            `json:"providerId"`
			ModelID      string            `json:"modelId"`
			Cwd          string            `json:"cwd"`
			OptionValues map[string]string `json:"optionValues"`
		}
		_ = decodeData(req.Payload, &payload)
		if _, err := d.syncMainConfig(payload.OwnerOpenID, payload.OwnerName, payload.ProviderID, payload.ModelID, payload.Cwd, payload.OptionValues); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		state, _ := LoadFeishuState()
		return IPCMessage{OK: true, Data: encodeData(map[string]any{
			"status":   d.statusPayload(),
			"bindings": bindingsSlice(state),
		})}
	case "feishu.createGroup":
		var payload struct {
			SessionID          string `json:"sessionId"`
			Title              string `json:"title"`
			Cwd                string `json:"cwd"`
			ProviderID         string `json:"providerId"`
			ModelID            string `json:"modelId"`
			ACPSessionID       string `json:"acpSessionId"`
			ACPSessionProvider string `json:"acpSessionProvider"`
			Origin             string `json:"origin"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		result, err := d.createGroup(ctx, payload.SessionID, payload.Title, payload.Cwd, payload.ProviderID, payload.ModelID, payload.ACPSessionID, payload.ACPSessionProvider, payload.Origin)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(result)}
	case "feishu.pushPanelReply":
		var payload struct {
			SessionID   string `json:"sessionId"`
			UserMessage string `json:"userMessage"`
			Markdown    string `json:"markdown"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		result, err := d.pushPanelReply(payload.SessionID, payload.UserMessage, payload.Markdown)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(result)}
	case "feishu.unbind":
		var payload struct {
			SessionID string `json:"sessionId"`
			ChatID    string `json:"chatId"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		binding, err := d.unbind(payload.SessionID, payload.ChatID)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		data := map[string]any{"detached": true}
		if binding != nil {
			data["binding"] = binding
		}
		return IPCMessage{OK: true, Data: encodeData(data)}
	case "feishu.dissolve":
		var payload struct {
			SessionID string `json:"sessionId"`
			ChatID    string `json:"chatId"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		binding, err := d.dissolveGroup(payload.SessionID, payload.ChatID)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(map[string]any{"removed": binding})}
	case "feishu.respondToAll":
		var payload struct {
			ChatID string `json:"chatId"`
			Value  bool   `json:"value"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		binding, err := d.setRespondToAll(payload.ChatID, payload.Value)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(binding)}
	case "feishu.respondToOthers":
		var payload struct {
			ChatID string `json:"chatId"`
			Value  bool   `json:"value"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		binding, err := d.setRespondToOthers(payload.ChatID, payload.Value)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(binding)}
	case "feishu.refreshGroups":
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		d.mu.Lock()
		profile := d.profile
		enabled := d.feishuEnabled
		d.mu.Unlock()
		if !enabled || profile == "" {
			state, _ := LoadFeishuState()
			return IPCMessage{OK: true, Data: encodeData(map[string]any{"bindings": bindingsSlice(state)})}
		}
		removed, err := d.syncGroups(ctx, profile, true)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		state, _ := LoadFeishuState()
		return IPCMessage{OK: true, Data: encodeData(map[string]any{"bindings": bindingsSlice(state), "removed": removed})}
	case "feishu.mainPrompt":
		var payload struct {
			Text         string            `json:"text"`
			MessageID    string            `json:"messageId"`
			ProviderID   string            `json:"providerId"`
			ModelID      string            `json:"modelId"`
			OptionValues map[string]string `json:"optionValues"`
			Cwd          string            `json:"cwd"`
			Policy       string            `json:"policy"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		if payload.ProviderID != "" || payload.ModelID != "" || payload.OptionValues != nil {
			if _, err := d.syncMainConfig("", "", payload.ProviderID, payload.ModelID, payload.Cwd, payload.OptionValues); err != nil {
				return IPCMessage{Error: err.Error()}
			}
		}
		if err := d.enqueueMainPrompt(payload.Text, payload.MessageID, payload.ProviderID, payload.ModelID, payload.Cwd); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(map[string]any{"queued": true})}
	case "feishu.mainCancel":
		var payload struct {
			SessionID string `json:"sessionId"`
			ChatKey   string `json:"chatKey"`
			DropQueue *bool  `json:"dropQueued"`
			WaitMs    int    `json:"waitMs"`
		}
		_ = decodeData(req.Payload, &payload)
		return IPCMessage{OK: true, Data: encodeData(d.cancelConversation(payload.SessionID, payload.ChatKey, payload.DropQueue, payload.WaitMs))}
	case "feishu.queuedSnapshot":
		return IPCMessage{OK: true, Data: encodeData(d.queuedTasksSnapshot())}
	case "feishu.updateQueued":
		var payload struct {
			SessionID   string              `json:"sessionId"`
			MessageID   string              `json:"messageId"`
			Text        string              `json:"text"`
			Attachments []JournalAttachment `json:"attachments"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		q := d.queueFor(d.resolveConversationKey(payload.SessionID))
		q.mu.Lock()
		idx := queuedTaskIndex(q, payload.MessageID, payload.SessionID)
		if idx >= 0 {
			task := q.items[idx]
			task.UserText = payload.Text
			task.PromptText = payload.Text
			task.Attachments = payload.Attachments
		}
		q.mu.Unlock()
		if idx < 0 {
			return IPCMessage{Error: "queued message not found"}
		}
		return IPCMessage{OK: true}
	case "feishu.dropQueued":
		var payload struct {
			SessionID string `json:"sessionId"`
			MessageID string `json:"messageId"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		q := d.queueFor(d.resolveConversationKey(payload.SessionID))
		var dropped *chatTask
		q.mu.Lock()
		if idx := queuedTaskIndex(q, payload.MessageID, payload.SessionID); idx >= 0 {
			dropped = q.items[idx]
			q.items = append(q.items[:idx], q.items[idx+1:]...)
		}
		q.mu.Unlock()
		if dropped == nil {
			return IPCMessage{Error: "queued message not found"}
		}
		d.removeTaskReaction("", dropped)
		d.broadcastEvent("feishu.queuedCleared", map[string]any{"sessionId": payload.SessionID, "messageIds": []string{payload.MessageID}, "revision": d.conversationRevision(payload.SessionID)})
		return IPCMessage{OK: true, Data: encodeData(map[string]any{"dropped": []string{payload.MessageID}})}
	case "feishu.reorderQueued":
		var payload struct {
			SessionID  string   `json:"sessionId"`
			MessageIDs []string `json:"messageIds"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		q := d.queueFor(d.resolveConversationKey(payload.SessionID))
		q.mu.Lock()
		byID := map[string]*chatTask{}
		for _, task := range q.items {
			if task != nil && task.SessionID == payload.SessionID {
				byID[task.MessageID] = task
			}
		}
		ordered := make([]*chatTask, 0, len(payload.MessageIDs))
		seen := map[string]bool{}
		for _, id := range payload.MessageIDs {
			if task := byID[id]; task != nil && !seen[id] {
				ordered = append(ordered, task)
				seen[id] = true
			}
		}
		if len(ordered) > 0 {
			next := make([]*chatTask, 0, len(q.items))
			at := 0
			for _, task := range q.items {
				if task != nil && task.SessionID == payload.SessionID && byID[task.MessageID] != nil {
					if at < len(ordered) {
						next = append(next, ordered[at])
						at++
					}
					continue
				}
				next = append(next, task)
			}
			next = append(next, ordered[at:]...)
			q.items = next
		}
		q.mu.Unlock()
		return IPCMessage{OK: true}
	case "feishu.mainRewind":
		var payload struct {
			SessionID     string `json:"sessionId"`
			FromMessageID string `json:"fromMessageId"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		result, err := d.rewindMainSession(payload.SessionID, payload.FromMessageID)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true, Data: encodeData(result)}
	case "feishu.sessionConfig":
		var payload struct {
			SessionID      string            `json:"sessionId"`
			ProviderID     string            `json:"providerId"`
			ModelID        string            `json:"modelId"`
			OptionValues   map[string]string `json:"optionValues"`
			ModeID         string            `json:"modeId"`
			Policy         string            `json:"policy"`
			AvailableModes []string          `json:"availableModes"`
			Revision       int64             `json:"revision"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		result, err := d.syncSessionConfigFromPanel(payload.SessionID, payload.ProviderID, payload.ModelID, payload.OptionValues, payload.ModeID, payload.Policy, payload.AvailableModes, payload.Revision)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		state, _ := LoadFeishuState()
		return IPCMessage{OK: true, Data: encodeData(map[string]any{
			"result":   result,
			"status":   d.statusPayload(),
			"bindings": bindingsSlice(state),
		})}
	case "feishu.mainConfig":
		var payload struct {
			ProviderID   string            `json:"providerId"`
			ModelID      string            `json:"modelId"`
			Cwd          string            `json:"cwd"`
			OptionValues map[string]string `json:"optionValues"`
		}
		if err := decodeData(req.Payload, &payload); err != nil {
			return IPCMessage{Error: err.Error()}
		}
		_, err := d.syncMainConfig("", "", payload.ProviderID, payload.ModelID, payload.Cwd, payload.OptionValues)
		if err != nil {
			return IPCMessage{Error: err.Error()}
		}
		return IPCMessage{OK: true}
	default:
		return IPCMessage{Error: "unknown daemon request: " + req.Event}
	}
}

func bindingsSlice(state *FeishuState) []FeishuBinding {
	return SortedBindings(state)
}

func (d *Daemon) syncMainConfig(ownerID, ownerName, providerID, modelID, cwd string, optionValues map[string]string) (*FeishuState, error) {
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return nil, err
	}
	changed := false
	if strings.TrimSpace(ownerID) != "" && state.OwnerOpenID != ownerID {
		state.OwnerOpenID = ownerID
		changed = true
	}
	if strings.TrimSpace(ownerName) != "" && state.OwnerName != ownerName {
		state.OwnerName = ownerName
		changed = true
	}
	trimmedProvider := strings.TrimSpace(providerID)
	trimmedModel := strings.TrimSpace(modelID)
	modelChanged := false
	providerChanged := trimmedProvider != "" && state.MainProviderID != trimmedProvider
	if providerChanged {
		state.MainProviderID = trimmedProvider
		state.MainACPSessionID = ""
		state.MainACPSessionProvider = ""
		if events, err := ReadJournal(FeishuMainSessionID); err == nil && BuildJournalContext(events, "") != "" {
			state.MainNeedsContext = true
		}
		if trimmedModel == "" {
			state.MainModelID = ""
			state.MainOptionValues = nil
			modelChanged = true
		}
		state.MainModeID = ""
		state.MainAvailableModes = nil
		changed = true
	}
	if trimmedModel != "" && state.MainModelID != trimmedModel {
		state.MainModelID = trimmedModel
		modelChanged = true
		changed = true
	}
	if optionValues != nil {
		cleaned := cleanMainOptionValues(optionValues)
		if !sameStringMap(state.MainOptionValues, cleaned) {
			state.MainOptionValues = cleaned
			changed = true
		}
	} else if (providerChanged || modelChanged) && len(state.MainOptionValues) > 0 {
		state.MainOptionValues = nil
		changed = true
	}
	if strings.TrimSpace(cwd) != "" && state.MainCwd != cwd {
		state.MainCwd = cwd
		changed = true
	}
	if changed {
		state.MainConfigRevision++
		if err := SaveFeishuState(state); err != nil {
			return nil, err
		}
		d.broadcastEvent("feishu.sessionConfig", map[string]any{
			"sessionId":      FeishuMainSessionID,
			"providerId":     state.MainProviderID,
			"modelId":        state.MainModelID,
			"optionValues":   state.MainOptionValues,
			"modeId":         state.MainModeID,
			"policy":         state.MainPolicy,
			"availableModes": state.MainAvailableModes,
			"revision":       state.MainConfigRevision,
		})
	}
	return state, nil
}

func cleanMainOptionValues(values map[string]string) map[string]string {
	if len(values) == 0 {
		return nil
	}
	cleaned := make(map[string]string, len(values))
	for configID, value := range values {
		configID = strings.TrimSpace(configID)
		value = strings.TrimSpace(value)
		if configID != "" && value != "" {
			cleaned[configID] = value
		}
	}
	if len(cleaned) == 0 {
		return nil
	}
	return cleaned
}

func sameStringMap(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for key, value := range a {
		if b[key] != value {
			return false
		}
	}
	return true
}

func (d *Daemon) unbind(sessionID, chatID string) (*FeishuBinding, error) {
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return nil, err
	}
	binding := BindingByChat(state, chatID)
	if binding == nil && chatID == "" {
		binding = BindingBySession(state, sessionID)
	}
	if binding == nil {
		if chatID != "" {
			if sessionID = strings.TrimSpace(sessionID); sessionID != "" {
				if err := ClearJournal(sessionID); err != nil {
					log.Log("connectors: clear orphan journal failed: " + err.Error())
				}
			}
			return nil, nil
		}
		return nil, errors.New("binding not found")
	}
	journalSessionID := binding.SessionID
	DetachBindingFromSession(state, binding)
	if err := SaveFeishuState(state); err != nil {
		return nil, err
	}
	if err := ClearJournal(journalSessionID); err != nil {
		log.Log("connectors: clear journal failed: " + err.Error())
	}
	if d.server != nil {
		d.server.Broadcast("feishu.binding", map[string]any{
			"chatId":    binding.ChatID,
			"sessionId": binding.SessionID,
			"binding":   binding,
			"detached":  true,
		})
	}
	return binding, nil
}

func (d *Daemon) dissolveGroup(sessionID, chatID string) (*FeishuBinding, error) {
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	_, profile, err := d.feishuConnector()
	if err != nil {
		return nil, err
	}
	state, err := LoadFeishuState()
	if err != nil {
		return nil, err
	}
	binding := BindingByChat(state, chatID)
	if binding == nil && strings.TrimSpace(chatID) == "" {
		binding = BindingBySession(state, sessionID)
	}
	if binding == nil {
		return nil, errors.New("binding not found")
	}
	if err := DissolveChat(profile, binding.ChatID); err != nil {
		return nil, err
	}
	RemoveBinding(state, binding.ChatID)
	if err := SaveFeishuState(state); err != nil {
		return nil, err
	}
	if binding.Origin == "bridge" {
		_ = ClearJournal(binding.SessionID)
	}
	if d.server != nil {
		d.server.Broadcast("feishu.binding.removed", map[string]any{
			"chatId":       binding.ChatID,
			"sessionId":    binding.SessionID,
			"origin":       binding.Origin,
			"clearSession": binding.Origin == "bridge",
		})
	}
	return binding, nil
}

func (d *Daemon) updateFeishuBinding(chatID string, update func(*FeishuBinding)) (*FeishuBinding, error) {
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return nil, err
	}
	binding := BindingByChat(state, chatID)
	if binding == nil {
		return nil, errors.New("binding not found")
	}
	update(binding)
	binding.UpdatedAt = time.Now().UnixMilli()
	if err := SaveFeishuState(state); err != nil {
		return nil, err
	}
	if d.server != nil {
		d.server.Broadcast("feishu.binding", map[string]any{
			"chatId":    binding.ChatID,
			"sessionId": binding.SessionID,
			"binding":   binding,
		})
	}
	return binding, nil
}

func (d *Daemon) setRespondToAll(chatID string, value bool) (*FeishuBinding, error) {
	return d.updateFeishuBinding(chatID, func(binding *FeishuBinding) {
		binding.RespondToAll = value
	})
}

func (d *Daemon) setRespondToOthers(chatID string, value bool) (*FeishuBinding, error) {
	return d.updateFeishuBinding(chatID, func(binding *FeishuBinding) {
		binding.RespondToOthers = value
	})
}

func newID(prefix string) string {
	buf := make([]byte, 8)
	_, _ = rand.Read(buf)
	return prefix + hex.EncodeToString(buf)
}

func sanitizeFileName(name string) string {
	base := filepath.Base(strings.TrimSpace(name))
	if base == "." || base == string(filepath.Separator) || base == "" {
		return "attachment"
	}
	var b strings.Builder
	for _, r := range base {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9',
			r == '.', r == '-', r == '_', r == ' ', r >= 0x4e00 && r <= 0x9fff:
			b.WriteRune(r)
		default:
			b.WriteRune('_')
		}
	}
	if b.Len() == 0 {
		return "attachment"
	}
	return b.String()
}

// daemonBinaryPath picks the executable that can actually be relaunched as the daemon.
// The installed runtime path wins; when it is missing (portable or sandboxed runs) the
// currently running executable is used instead of failing to start.
func daemonBinaryPath(preferred string) string {
	if trimmed := strings.TrimSpace(preferred); trimmed != "" {
		if _, err := os.Stat(trimmed); err == nil {
			return trimmed
		}
	}
	if fallback := strings.TrimSpace(paths.RuntimeBinaryPath()); fallback != "" {
		if _, err := os.Stat(fallback); err == nil {
			return fallback
		}
	}
	if executable, err := os.Executable(); err == nil && strings.TrimSpace(executable) != "" {
		return executable
	}
	return strings.TrimSpace(preferred)
}

func startDetachedDaemon(binary string) error {
	binary = daemonBinaryPath(binary)
	if daemonFresh(binary) {
		return nil
	}
	if err := os.MkdirAll(paths.ConnectorsDir(), 0o700); err != nil {
		return err
	}
	logFile, err := os.OpenFile(paths.ConnectorDaemonLogPath(), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer logFile.Close()
	cmd := exec.Command(binary, "connectors", "daemon")
	cmd.Stdin = nil
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	extraEnv := map[string]string{}
	if strings.TrimSpace(os.Getenv("OPENSIDER_DISABLE_DAEMON_SERVICE")) == "1" {
		extraEnv["OPENSIDER_DAEMON_PARENT_PID"] = fmt.Sprintf("%d", os.Getpid())
	}
	cmd.Env = mergedEnv(extraEnv)
	detachProcess(cmd)
	if err := cmd.Start(); err != nil {
		return err
	}
	_ = cmd.Process.Release()
	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		if client, err := DialIPC(); err == nil {
			client.Close()
			return nil
		}
		time.Sleep(150 * time.Millisecond)
	}
	return errors.New("connector daemon did not start")
}

const daemonFreshnessSkew = 2 * time.Second

var ensureDaemonMu sync.Mutex

// DaemonStatusCompatible reports whether a running daemon belongs to the current
// binary. A daemon left over from a previous host build rejects new RPCs with
// "unknown daemon request", so a version mismatch, a missing version, or a daemon that
// started before the binary on disk was replaced all count as stale.
func DaemonStatusCompatible(status map[string]any, binary string) bool {
	if status == nil {
		return false
	}
	rawVersion, hasVersion := status["version"]
	if !hasVersion {
		return false
	}
	daemonVersion := strings.TrimPrefix(strings.TrimSpace(fmt.Sprint(rawVersion)), "v")
	if daemonVersion == "" || daemonVersion != strings.TrimPrefix(version.Display(), "v") {
		return false
	}
	if strings.TrimSpace(binary) == "" {
		binary = daemonBinaryPath(paths.RuntimeBinaryPath())
	}
	info, err := os.Stat(binary)
	if err != nil {
		return true
	}
	startedAt, ok := anyInt64(status["startedAt"])
	if !ok || startedAt <= 0 {
		return true
	}
	return startedAt+daemonFreshnessSkew.Milliseconds() >= info.ModTime().UnixMilli()
}

func anyInt64(value any) (int64, bool) {
	switch n := value.(type) {
	case int:
		return int64(n), true
	case int64:
		return n, true
	case float64:
		return int64(n), true
	case json.Number:
		v, err := n.Int64()
		return v, err == nil
	}
	return 0, false
}

func queryDaemonStatus(timeout time.Duration) (map[string]any, error) {
	client, err := DialIPC()
	if err != nil {
		return nil, err
	}
	defer client.Close()
	raw, err := client.CallTimeout(timeout, "status", nil)
	if err != nil {
		return nil, err
	}
	var status map[string]any
	if err := json.Unmarshal(raw, &status); err != nil {
		return nil, err
	}
	return status, nil
}

func daemonFresh(binary string) bool {
	status, err := queryDaemonStatus(1500 * time.Millisecond)
	if err != nil {
		return false
	}
	return DaemonStatusCompatible(status, binary)
}

func waitDaemonFresh(binary string, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for {
		if daemonFresh(binary) {
			return true
		}
		if !time.Now().Before(deadline) {
			return false
		}
		time.Sleep(150 * time.Millisecond)
	}
}

func stopStaleDaemon() {
	raw, err := os.ReadFile(paths.ConnectorDaemonLockPath())
	if err != nil {
		return
	}
	var pid int
	_, _ = fmt.Sscanf(strings.TrimSpace(string(raw)), "%d", &pid)
	if pid <= 0 || !processAlive(pid) {
		return
	}
	terminateDaemonProcess(pid)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if !processAlive(pid) {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	if processAlive(pid) {
		killDaemonProcess(pid)
		time.Sleep(250 * time.Millisecond)
	}
}

// EnsureServiceAndDaemon installs the OS background service (best-effort) and ensures a
// daemon compatible with this host binary is running.
func EnsureServiceAndDaemon(binary string) error {
	serviceDisabled := strings.TrimSpace(os.Getenv("OPENSIDER_DISABLE_DAEMON_SERVICE")) == "1"
	if serviceDisabled && strings.HasSuffix(filepath.Base(os.Args[0]), ".test") {
		return errors.New("connector daemon binary is unavailable")
	}
	binary = daemonBinaryPath(binary)
	ensureDaemonMu.Lock()
	defer ensureDaemonMu.Unlock()
	if daemonFresh(binary) {
		return nil
	}
	stopStaleDaemon()
	if waitDaemonFresh(binary, 2*time.Second) {
		return nil
	}
	if !serviceDisabled {
		if err := InstallDaemonService(binary); err != nil {
			log.Log("connectors: install service failed: " + err.Error())
		}
	}
	if waitDaemonFresh(binary, 4*time.Second) {
		return nil
	}
	if err := startDetachedDaemon(binary); err != nil {
		return err
	}
	if waitDaemonFresh(binary, 3*time.Second) {
		return nil
	}
	return errors.New("connector daemon is still running an older version")
}

// ensureMainWelcome sends the first-connection DM welcome card once.
func (d *Daemon) ensureMainWelcome(ctx context.Context, profile string) {
	state, err := LoadFeishuState()
	if err != nil || state.MainWelcomeSent {
		return
	}
	connector, err := d.store.Get(IDFeishu)
	if err != nil {
		return
	}
	owner := strings.TrimSpace(connector.Config["ownerOpenId"])
	if owner == "" {
		owner = strings.TrimSpace(state.OwnerOpenID)
	}
	if owner == "" {
		return
	}
	// Let config settle / auth become ready.
	select {
	case <-ctx.Done():
		return
	case <-time.After(2 * time.Second):
	}
	text := "飞书已连接 OpenSider。你可以直接在这里和我聊天；定时任务和会话的状态通知也会发到这个会话。"
	card := BuildMarkdownCard("OpenSider 已连接", text)
	if _, err := SendCard(profile, state.MainChatID, owner, card, "opensider-main-welcome"); err != nil {
		log.Log("connectors: main welcome failed: " + err.Error())
		return
	}
	state.MainWelcomeSent = true
	_ = SaveFeishuState(state)
	message := JournalMessage{
		ID:        "welcome-main",
		Role:      "assistant",
		Text:      text,
		Source:    "feishu",
		CreatedAt: time.Now().Format(time.RFC3339),
	}
	_ = AppendJournal(FeishuMainSessionID, JournalEvent{
		Type: "message", ID: message.ID, Role: message.Role, Text: message.Text,
		Source: message.Source, CreatedAt: message.CreatedAt,
	})
	if d.server != nil {
		d.server.Broadcast("feishu.message", map[string]any{
			"sessionId": FeishuMainSessionID,
			"message":   message,
		})
	}
}

func (d *Daemon) queueFor(chatID string) *chatQueue {
	d.queuesMu.Lock()
	defer d.queuesMu.Unlock()
	q := d.queues[chatID]
	if q == nil {
		q = &chatQueue{}
		d.queues[chatID] = q
	}
	return q
}

func (d *Daemon) enqueueTask(task *chatTask) {
	if task != nil && task.Kind == "main" {
		d.mainMu.Lock()
		defer d.mainMu.Unlock()
	}
	d.enqueueTaskLocked(task)
}

func (d *Daemon) enqueueTaskLocked(task *chatTask) {
	q := d.queueFor(task.ChatID)
	q.mu.Lock()
	q.items = append(q.items, task)
	start := !q.running
	if start {
		q.running = true
	}
	q.mu.Unlock()
	if !start {
		payload := queuedTaskView(task)
		payload["revision"] = d.conversationRevision(task.SessionID)
		d.broadcastEvent("feishu.queued", payload)
	}
	if start {
		go d.drainQueue(task.ChatID, q)
	}
}

func queuedTaskSource(task *chatTask) string {
	if task != nil && task.PanelOrigin {
		return "panel"
	}
	return "feishu"
}

func queuedTaskView(task *chatTask) map[string]any {
	view := map[string]any{
		"sessionId": task.SessionID,
		"messageId": task.MessageID,
		"text":      task.UserText,
		"source":    queuedTaskSource(task),
	}
	if len(task.Attachments) > 0 {
		view["attachments"] = task.Attachments
	}
	return view
}

// holdQueue keeps drainOnce from starting the next queued task while a send-now prompt is
// being placed at the front of the queue.
func (d *Daemon) holdQueue(q *chatQueue) {
	if q == nil {
		return
	}
	q.mu.Lock()
	q.hold++
	q.mu.Unlock()
}

func (d *Daemon) releaseQueueHold(q *chatQueue) {
	if q == nil {
		return
	}
	q.mu.Lock()
	if q.hold > 0 {
		q.hold--
	}
	q.mu.Unlock()
}

// queuedTaskIndex returns the position of a queued task for the session (caller holds q.mu).
func queuedTaskIndex(q *chatQueue, messageID, sessionID string) int {
	if strings.TrimSpace(messageID) == "" {
		return -1
	}
	for i, task := range q.items {
		if task != nil && task.MessageID == messageID && task.SessionID == sessionID {
			return i
		}
	}
	return -1
}

// queuedTasksSnapshot lists the queued messages of every conversation keyed by session.
func (d *Daemon) queuedTasksSnapshot() map[string][]map[string]any {
	d.queuesMu.Lock()
	queues := make([]*chatQueue, 0, len(d.queues))
	for _, q := range d.queues {
		queues = append(queues, q)
	}
	d.queuesMu.Unlock()
	snapshot := map[string][]map[string]any{}
	for _, q := range queues {
		q.mu.Lock()
		for _, task := range q.items {
			if task == nil || strings.TrimSpace(task.SessionID) == "" {
				continue
			}
			snapshot[task.SessionID] = append(snapshot[task.SessionID], queuedTaskView(task))
		}
		q.mu.Unlock()
	}
	return snapshot
}

func (d *Daemon) beginActiveTask(key string, parent context.Context) (context.Context, *activeChatTask) {
	return d.beginActiveTaskFor(key, "", "", parent)
}

func (d *Daemon) beginActiveTaskFor(key, sessionID, messageID string, parent context.Context) (context.Context, *activeChatTask) {
	ctx, cancel := context.WithCancel(parent)
	task := &activeChatTask{cancel: cancel, done: make(chan struct{}), key: key, sessionID: sessionID, messageID: messageID, startedAt: time.Now()}
	d.activeMu.Lock()
	d.active[key] = task
	d.activeMu.Unlock()
	return ctx, task
}

func (d *Daemon) endActiveTask(key string, task *activeChatTask) {
	if task == nil {
		return
	}
	d.activeMu.Lock()
	if d.active[key] == task {
		delete(d.active, key)
	}
	d.activeMu.Unlock()
	task.cancel()
	close(task.done)
}

func (d *Daemon) cancelActiveTask(key string, silent bool) *activeChatTask {
	d.activeMu.Lock()
	task := d.active[key]
	if task != nil && silent {
		task.silent = true
	}
	d.activeMu.Unlock()
	if task != nil {
		task.cancel()
	}
	return task
}

func (d *Daemon) markActiveTaskSuperseded(task *activeChatTask) {
	if task == nil {
		return
	}
	d.activeMu.Lock()
	task.superseded = true
	d.activeMu.Unlock()
}

func (d *Daemon) activeTaskSuperseded(task *activeChatTask) bool {
	if task == nil {
		return false
	}
	d.activeMu.Lock()
	defer d.activeMu.Unlock()
	return task.superseded
}

func (d *Daemon) activeTaskSilent(task *activeChatTask) bool {
	if task == nil {
		return false
	}
	d.activeMu.Lock()
	defer d.activeMu.Unlock()
	return task.silent
}

func (d *Daemon) dropQueuedTasks(key string) []*chatTask {
	q := d.queueFor(key)
	q.mu.Lock()
	items := q.items
	q.items = nil
	q.mu.Unlock()
	return items
}

func (d *Daemon) resolveConversationKey(sessionID string) string {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" || sessionID == FeishuMainSessionID {
		return FeishuMainSessionID
	}
	if state, err := LoadFeishuState(); err == nil {
		if b := BindingBySession(state, sessionID); b != nil && strings.TrimSpace(b.ChatID) != "" {
			return b.ChatID
		}
	}
	if key := d.activeKeyForSession(sessionID); key != "" {
		return key
	}
	return sessionID
}

func (d *Daemon) activeKeyForSession(sessionID string) string {
	d.activeMu.Lock()
	defer d.activeMu.Unlock()
	for key, task := range d.active {
		if task != nil && task.sessionID == sessionID {
			return key
		}
	}
	return ""
}

func (d *Daemon) sessionIDForKey(key string) string {
	key = strings.TrimSpace(key)
	if key == "" || key == FeishuMainSessionID {
		return FeishuMainSessionID
	}
	if state, err := LoadFeishuState(); err == nil {
		if b := BindingByChat(state, key); b != nil {
			return b.SessionID
		}
	}
	return key
}

// cancelActiveSession cancels the active task whose session matches, whatever key it was registered under.
func (d *Daemon) cancelActiveSession(sessionID string, silent bool) *activeChatTask {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return nil
	}
	d.activeMu.Lock()
	var task *activeChatTask
	for _, candidate := range d.active {
		if candidate != nil && candidate.sessionID == sessionID {
			task = candidate
			if silent {
				candidate.silent = true
			}
			break
		}
	}
	d.activeMu.Unlock()
	if task != nil {
		task.cancel()
	}
	return task
}

func waitActiveTask(task *activeChatTask, wait time.Duration) {
	if task == nil || task.done == nil || wait <= 0 {
		return
	}
	select {
	case <-task.done:
	case <-time.After(wait):
	}
}

// stopConversation drops the daemon-side queue for a conversation and cancels its active turn.
func (d *Daemon) stopConversation(key, sessionID string, drop bool) (*activeChatTask, []string) {
	droppedIDs := []string{}
	if drop {
		for _, task := range d.dropQueuedTasks(key) {
			if task == nil {
				continue
			}
			droppedIDs = append(droppedIDs, task.MessageID)
			d.removeTaskReaction("", task)
		}
	}
	active := d.cancelActiveTask(key, false)
	if active == nil && sessionID != "" {
		active = d.cancelActiveSession(sessionID, false)
	}
	return active, droppedIDs
}

func (d *Daemon) cancelConversation(sessionID, chatKey string, dropQueued *bool, waitMs int) map[string]any {
	sessionID = strings.TrimSpace(sessionID)
	key := strings.TrimSpace(chatKey)
	if key == "" {
		key = d.resolveConversationKey(sessionID)
	}
	if sessionID == "" {
		sessionID = d.sessionIDForKey(key)
	}
	drop := dropQueued == nil || *dropQueued
	active, droppedIDs := d.stopConversation(key, sessionID, drop)
	if waitMs > 0 && active != nil {
		if waitMs > 8000 {
			waitMs = 8000
		}
		waitActiveTask(active, time.Duration(waitMs)*time.Millisecond)
	}
	revision := d.conversationRevision(sessionID)
	reason := "idle"
	activeMessageID := ""
	if active != nil {
		reason = "cancelled"
		activeMessageID = active.messageID
	}
	result := map[string]any{
		"cancelled":         active != nil,
		"reason":            reason,
		"chatKey":           key,
		"sessionId":         sessionID,
		"activeMessageId":   activeMessageID,
		"droppedQueued":     len(droppedIDs),
		"droppedMessageIds": droppedIDs,
		"revision":          revision,
	}
	if sessionID != "" {
		d.broadcastEvent("feishu.busy", map[string]any{"sessionId": sessionID, "busy": false, "cancelled": active != nil, "revision": revision})
		if len(droppedIDs) > 0 {
			d.broadcastEvent("feishu.queuedCleared", map[string]any{"sessionId": sessionID, "messageIds": droppedIDs, "revision": revision})
		}
	}
	log.Log(fmt.Sprintf("connectors: cancel session=%s key=%s cancelled=%t droppedQueue=%d", sessionID, key, active != nil, len(droppedIDs)))
	return result
}

// interruptConversation cancels the running turn of a conversation before a "send now"
// prompt is queued. Queued tasks are kept: the caller holds the queue and places the
// replacement at its front, so the remaining queue runs after it.
func (d *Daemon) interruptConversation(key, sessionID string) {
	if strings.TrimSpace(key) == "" {
		key = d.resolveConversationKey(sessionID)
	}
	for attempt := 0; attempt < 3; attempt++ {
		active, _ := d.stopConversation(key, sessionID, false)
		if active == nil {
			return
		}
		// Mark the cancelled turn so the panel keeps the running state and queue for the
		// replacement turn instead of treating its busy:false as the end of the turn.
		d.markActiveTaskSuperseded(active)
		waitActiveTask(active, 5*time.Second)
	}
}

func (d *Daemon) drainQueue(chatID string, q *chatQueue) {
	q.mu.Lock()
	if q.draining {
		q.mu.Unlock()
		return
	}
	q.draining = true
	q.mu.Unlock()
	for d.drainOnce(chatID, q) {
	}
}

// drainOnce pops and runs one queued task. It reports false once the queue is empty and
// the draining flag is released; panics are contained so a task can never wedge the queue.
func (d *Daemon) drainOnce(chatID string, q *chatQueue) (more bool) {
	defer func() {
		if rec := recover(); rec != nil {
			log.Log(fmt.Sprintf("connectors: queue task panic key=%s: %v", chatID, rec))
			more = true
		}
	}()
	q.mu.Lock()
	// A send-now interrupt holds the queue while it cancels the running turn; wait until the
	// replacement prompt is in place instead of starting the next queued task.
	for q.hold > 0 {
		q.mu.Unlock()
		time.Sleep(10 * time.Millisecond)
		q.mu.Lock()
	}
	if len(q.items) == 0 {
		q.running = false
		q.draining = false
		q.mu.Unlock()
		return false
	}
	task := q.items[0]
	q.items = q.items[1:]
	q.mu.Unlock()
	task.HistoryRevision = d.conversationRevision(task.SessionID)
	d.processTask(task)
	return true
}

func (d *Daemon) queueWatchdog(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			d.reapStuckQueues()
			d.reportLongRunningTasks()
		}
	}
}

// reapStuckQueues restarts queues that claim to be running without an active drain loop.
func (d *Daemon) reapStuckQueues() {
	d.queuesMu.Lock()
	keys := make([]string, 0, len(d.queues))
	for key := range d.queues {
		keys = append(keys, key)
	}
	d.queuesMu.Unlock()
	for _, key := range keys {
		q := d.queueFor(key)
		q.mu.Lock()
		stuck := q.running && !q.draining
		items := len(q.items)
		restart := false
		if stuck {
			q.running = items > 0
			restart = q.running
		}
		q.mu.Unlock()
		if !stuck {
			continue
		}
		log.Log(fmt.Sprintf("connectors: recovered stuck queue key=%s items=%d", key, items))
		if restart {
			go d.drainQueue(key, q)
		}
	}
}

func (d *Daemon) reportLongRunningTasks() {
	d.activeMu.Lock()
	overdue := []string{}
	for key, task := range d.active {
		if task != nil && !task.startedAt.IsZero() && time.Since(task.startedAt) > 25*time.Minute {
			overdue = append(overdue, key+"("+task.messageID+")")
		}
	}
	d.activeMu.Unlock()
	if len(overdue) > 0 {
		log.Log("connectors: active task overdue " + strings.Join(overdue, ", "))
	}
}

func (d *Daemon) broadcastEvent(event string, payload any) {
	if d.server != nil {
		d.server.Broadcast(event, payload)
	}
}

func (d *Daemon) cleanupPending() {
	d.pendingMu.Lock()
	items := make([]*pendingInteraction, 0, len(d.pending))
	for _, item := range d.pending {
		items = append(items, item)
	}
	d.pending = map[string]*pendingInteraction{}
	d.pendingByMessage = map[string]string{}
	d.pendingMu.Unlock()
	for _, item := range items {
		d.resolveInteraction(item, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}, "已取消", "")
	}
}

// helper to write JSON to a loggable buffer
func compactJSON(v any) string {
	raw, err := json.Marshal(v)
	if err != nil {
		return ""
	}
	var buf bytes.Buffer
	_ = json.Compact(&buf, raw)
	return buf.String()
}
