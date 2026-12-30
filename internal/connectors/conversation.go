package connectors

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// PanelConversationRequest submits UI messages to the same queue as Feishu messages.
type PanelConversationRequest struct {
	SessionID      string              `json:"sessionId"`
	MessageID      string              `json:"messageId"`
	Text           string              `json:"text"`
	ProviderID     string              `json:"providerId"`
	ModelID        string              `json:"modelId"`
	Policy         string              `json:"policy"`
	ModeID         string              `json:"modeId"`
	OptionValues   map[string]string   `json:"optionValues"`
	AvailableModes []string            `json:"availableModes"`
	History        []JournalEvent      `json:"history"`
	Attachments    []JournalAttachment `json:"attachments"`
	Reset          bool                `json:"reset"`
	Revision       int64               `json:"revision"`
	Interrupt      bool                `json:"interrupt"`
	// Channel marks a control message from the panel (e.g. "user handled the takeover"):
	// it runs a turn but is not journaled as a visible user message.
	Channel bool `json:"channel"`
}

func replaceConversationJournal(sessionID string, events []JournalEvent) error {
	journalMu.Lock()
	defer journalMu.Unlock()
	var buf bytes.Buffer
	for _, event := range events {
		raw, err := json.Marshal(event)
		if err != nil {
			return err
		}
		buf.Write(raw)
		buf.WriteByte('\n')
	}
	if err := os.MkdirAll(filepath.Dir(journalPath(sessionID)), 0700); err != nil {
		return err
	}
	return writeAtomic(journalPath(sessionID), buf.Bytes(), 0600)
}

func (d *Daemon) submitPanelConversation(req PanelConversationRequest) (map[string]any, error) {
	if strings.TrimSpace(req.SessionID) == "" || (!req.Reset && (strings.TrimSpace(req.MessageID) == "" || (strings.TrimSpace(req.Text) == "" && len(req.Attachments) == 0))) {
		return nil, errors.New("invalid conversation message")
	}
	_, profile, profileErr := d.feishuConnector()
	if profileErr != nil && req.SessionID == FeishuMainSessionID {
		return nil, profileErr
	}
	// Send now holds the conversation queue while it cancels the running turn, so the
	// replacement prompt can be placed at the front before the next queued task starts.
	var holdQueue *chatQueue
	var interruptKey string
	if req.Interrupt && !req.Reset {
		interruptKey = d.resolveConversationKey(req.SessionID)
		holdQueue = d.queueFor(interruptKey)
		d.holdQueue(holdQueue)
		defer d.releaseQueueHold(holdQueue)
	}
	var queuedBroadcast map[string]any
	defer func() {
		if queuedBroadcast != nil {
			d.broadcastEvent("feishu.queued", queuedBroadcast)
		}
	}()
	if holdQueue != nil {
		d.interruptConversation(interruptKey, req.SessionID)
	}
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return nil, err
	}
	key := FeishuMainSessionID
	chatID := state.MainChatID
	revision := state.MainHistoryRevision
	binding := BindingBySession(state, req.SessionID)
	kind := "main"
	if req.SessionID != FeishuMainSessionID {
		if binding == nil {
			// Panel-only conversations run through the same daemon runtime as bound
			// sessions; they simply never relay to Feishu.
			kind = "panel"
			key = req.SessionID
			chatID = ""
			revision = state.PanelRevisions[req.SessionID]
		} else {
			key = binding.ChatID
			chatID = binding.ChatID
			revision = binding.HistoryRevision
			kind = "group"
		}
	}
	q := d.queueFor(key)
	q.mu.Lock()
	defer q.mu.Unlock()
	if req.Reset && q.running {
		return nil, errors.New("conversation is still running")
	}
	if req.Revision != revision {
		return nil, errors.New("conversation history changed; reload before sending")
	}
	if kind == "panel" {
		if state.PanelConfigs == nil {
			state.PanelConfigs = map[string]*PanelSessionConfig{}
		}
		panel := state.PanelConfigs[req.SessionID]
		if panel == nil {
			panel = &PanelSessionConfig{SessionID: req.SessionID}
			state.PanelConfigs[req.SessionID] = panel
		}
		changedPanel := false
		if provider := strings.TrimSpace(req.ProviderID); provider != "" && panel.ProviderID != provider {
			if panel.ProviderID != "" && panel.ProviderID != provider {
				panel.ModelID = ""
				panel.OptionValues = nil
				panel.ModeID = ""
				panel.AvailableModes = nil
			}
			panel.ProviderID = provider
			changedPanel = true
		}
		if model := strings.TrimSpace(req.ModelID); model != "" && panel.ModelID != model {
			panel.ModelID = model
			changedPanel = true
		}
		if options := cleanSessionOptionValues(req.OptionValues); !sameStringMap(panel.OptionValues, options) {
			panel.OptionValues = options
			changedPanel = true
		}
		if mode := strings.TrimSpace(req.ModeID); mode != "" && panel.ModeID != mode {
			panel.ModeID = mode
			changedPanel = true
		}
		if policy := strings.TrimSpace(req.Policy); policy != "" && panel.Policy != policy {
			panel.Policy = policy
			changedPanel = true
		}
		if modes := cloneStringSlice(req.AvailableModes); len(modes) > 0 && !sameStringSlice(panel.AvailableModes, modes) {
			panel.AvailableModes = modes
			changedPanel = true
		}
		if changedPanel {
			panel.ConfigRevision++
			panel.UpdatedAt = time.Now().UnixMilli()
			if err := SaveFeishuState(state); err != nil {
				return nil, err
			}
		}
	}
	if req.ProviderID != "" && kind != "panel" {
		if kind == "main" {
			state.MainProviderID = req.ProviderID
			state.MainModelID = req.ModelID
			state.MainOptionValues = req.OptionValues
			state.MainModeID = req.ModeID
			state.MainPolicy = req.Policy
		} else {
			binding.ProviderID = req.ProviderID
			binding.ModelID = req.ModelID
			binding.OptionValues = req.OptionValues
			binding.ModeID = req.ModeID
			binding.Policy = req.Policy
		}
		if err := SaveFeishuState(state); err != nil {
			return nil, err
		}
	}
	events, err := ReadJournal(req.SessionID)
	if err != nil {
		return nil, err
	}
	for _, event := range events {
		if event.ID == req.MessageID && !req.Reset {
			return map[string]any{"revision": revision, "duplicate": true}, nil
		}
	}
	if !(req.Interrupt && !req.Reset) {
		for _, task := range q.items {
			if task.MessageID == req.MessageID {
				return map[string]any{"revision": revision, "duplicate": true}, nil
			}
		}
	}
	changed := false
	if req.Reset {
		events = nil
		revision++
		changed = true
	}
	known := map[string]bool{}
	for _, event := range events {
		known[event.ID] = true
	}
	history := req.History
	if req.Channel || (!req.Reset && binding != nil && binding.HistorySeeded) {
		history = nil
	}
	if !req.Reset && kind == "main" {
		history = nil
	}
	// Once a panel conversation has a journal, the journal is authoritative; only the first
	// turn seeds history from the panel, and resets pass an explicit replacement prefix.
	if !req.Reset && kind == "panel" && len(events) > 0 {
		history = nil
	}
	for _, event := range history {
		if event.Type != "message" || event.ID == "" || known[event.ID] {
			continue
		}
		event.Source = "plugin"
		events = append(events, event)
		known[event.ID] = true
		changed = true
	}
	if binding != nil && !binding.HistorySeeded && !changed {
		binding.HistorySeeded = true
		if err := SaveFeishuState(state); err != nil {
			return nil, err
		}
	}
	if changed {
		if !req.Reset {
			sort.SliceStable(events, func(i, j int) bool { return events[i].CreatedAt < events[j].CreatedAt })
		}
		// A reset that replaces a message (edit-resend / regenerate) keeps the replacement
		// user message in the new branch immediately so the panel and journal agree.
		if req.Reset && strings.TrimSpace(req.MessageID) != "" && !known[req.MessageID] {
			events = append(events, JournalEvent{
				Type:        "message",
				ID:          req.MessageID,
				Role:        "user",
				Text:        req.Text,
				Attachments: req.Attachments,
				Source:      "plugin",
				CreatedAt:   time.Now().Format(time.RFC3339),
			})
			known[req.MessageID] = true
		}
		if err := replaceConversationJournal(req.SessionID, events); err != nil {
			return nil, err
		}
		switch kind {
		case "main":
			state.MainACPSessionID = ""
			state.MainACPSessionProvider = ""
			state.MainNeedsContext = true
			state.MainHistoryRevision = revision
		case "group":
			binding.ACPSessionID = ""
			binding.ACPSessionProvider = ""
			binding.NeedsContext = true
			binding.HistoryRevision = revision
			binding.HistorySeeded = true
		default:
			state.PanelRevisions[req.SessionID] = revision
		}
		if err := SaveFeishuState(state); err != nil {
			return nil, err
		}
	}
	if req.Reset && req.MessageID == "" {
		d.cancelSessionInteractions(req.SessionID)
		d.broadcastEvent("feishu.historyReset", map[string]any{"sessionId": req.SessionID, "revision": revision, "messages": events})
		return map[string]any{"revision": revision}, nil
	}
	if req.Interrupt && !req.Reset {
		// Send now on a queued message promotes that task instead of creating a duplicate, so
		// a Feishu-origin queued message keeps its origin and is replied to in Feishu.
		if idx := queuedTaskIndex(q, req.MessageID, req.SessionID); idx >= 0 {
			promoted := q.items[idx]
			rest := append([]*chatTask{}, q.items[:idx]...)
			rest = append(rest, q.items[idx+1:]...)
			q.items = append([]*chatTask{promoted}, rest...)
			if req.ProviderID != "" {
				promoted.ProviderID = req.ProviderID
			}
			if req.ModelID != "" {
				promoted.ModelID = req.ModelID
			}
			if req.Policy != "" {
				promoted.Policy = req.Policy
			}
			if req.ModeID != "" {
				promoted.ModeID = req.ModeID
			}
			if len(req.AvailableModes) > 0 {
				promoted.AvailableModes = cloneStringSlice(req.AvailableModes)
			}
			if req.OptionValues != nil {
				promoted.OptionValues = req.OptionValues
			}
			log.Log(fmt.Sprintf("connectors: send now promoted session=%s message=%s source=%s", req.SessionID, req.MessageID, queuedTaskSource(promoted)))
			return map[string]any{"revision": revision, "queued": false, "interrupt": true, "promoted": true}, nil
		}
	}
	var allowed map[string]bool
	if state.OwnerOpenID != "" {
		allowed = map[string]bool{state.OwnerOpenID: true}
	}
	task := &chatTask{Kind: kind, ChatID: key, ReplyChatID: chatID, SessionID: req.SessionID, MessageID: req.MessageID, UserID: state.OwnerOpenID, UserText: req.Text, PromptText: req.Text, PanelOrigin: true, Channel: req.Channel, Profile: profile, ProviderID: req.ProviderID, ModelID: req.ModelID, Policy: req.Policy, ModeID: req.ModeID, AvailableModes: cloneStringSlice(req.AvailableModes), Attachments: req.Attachments, HistoryRevision: revision, OptionValues: req.OptionValues, Allowed: allowed}
	queued := q.running
	if req.Interrupt && !req.Reset {
		q.items = append([]*chatTask{task}, q.items...)
	} else {
		q.items = append(q.items, task)
	}
	if !q.running {
		q.running = true
		go d.drainQueue(key, q)
	}
	if queued && !req.Reset && !req.Channel {
		queuedBroadcast = map[string]any{
			"sessionId": req.SessionID,
			"messageId": req.MessageID,
			"text":      req.Text,
			"source":    "panel",
			"revision":  revision,
		}
		if len(req.Attachments) > 0 {
			queuedBroadcast["attachments"] = req.Attachments
		}
	}
	if req.Reset {
		d.cancelSessionInteractions(req.SessionID)
		d.broadcastEvent("feishu.historyReset", map[string]any{"sessionId": req.SessionID, "revision": revision, "messages": events})
	}
	log.Log(fmt.Sprintf("connectors: panel prompt session=%s message=%s queued=%t interrupt=%t", req.SessionID, req.MessageID, queued, req.Interrupt))
	return map[string]any{"revision": revision, "queued": queued, "interrupt": req.Interrupt}, nil
}

func (d *Daemon) cancelSessionInteractions(sessionID string) {
	d.pendingMu.Lock()
	var items []*pendingInteraction
	for _, p := range d.pending {
		if p.SessionID == sessionID {
			items = append(items, p)
		}
	}
	d.pendingMu.Unlock()
	for _, p := range items {
		d.resolveInteraction(p, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}, "已取消", "")
	}
}

func (d *Daemon) conversationRevision(sessionID string) int64 {
	state, err := LoadFeishuState()
	if err != nil {
		return 0
	}
	if sessionID == FeishuMainSessionID {
		return state.MainHistoryRevision
	}
	if b := BindingBySession(state, sessionID); b != nil {
		return b.HistoryRevision
	}
	return state.PanelRevisions[sessionID]
}

func journalUser(task *chatTask) JournalMessage {
	source := "feishu"
	if task.PanelOrigin {
		source = "plugin"
	}
	return JournalMessage{ID: task.MessageID, Role: "user", Text: task.UserText, Attachments: task.Attachments, Sender: task.SenderName, Source: source, CreatedAt: time.Now().Format(time.RFC3339)}
}

func (d *Daemon) seedLegacyPanelHistory(sessionID string) {
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return
	}
	binding := BindingBySession(state, sessionID)
	if binding == nil || binding.HistorySeeded || binding.Origin == "external" {
		return
	}
	// Session files are written by the Host; do not permit a session id to escape the directory.
	if strings.ContainsAny(sessionID, "/\\") {
		return
	}
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(paths.UIStatePath()), "sessions", sessionID+".json"))
	if err != nil {
		return
	}
	var body struct {
		Messages []struct {
			ID        string `json:"id"`
			Role      string `json:"role"`
			CreatedAt string `json:"createdAt"`
			Content   []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
			Attachments []JournalAttachment `json:"attachments"`
		} `json:"messages"`
	}
	if json.Unmarshal(raw, &body) != nil {
		return
	}
	events, err := ReadJournal(sessionID)
	if err != nil {
		return
	}
	known := map[string]bool{}
	for _, e := range events {
		known[e.ID] = true
	}
	for _, m := range body.Messages {
		if m.ID == "" || known[m.ID] {
			continue
		}
		var text strings.Builder
		for _, p := range m.Content {
			if p.Type == "text" {
				text.WriteString(p.Text)
			}
		}
		events = append(events, JournalEvent{Type: "message", ID: m.ID, Role: m.Role, Text: text.String(), CreatedAt: m.CreatedAt, Source: "plugin", Attachments: m.Attachments})
		known[m.ID] = true
	}
	sort.SliceStable(events, func(i, j int) bool { return events[i].CreatedAt < events[j].CreatedAt })
	if replaceConversationJournal(sessionID, events) != nil {
		return
	}
	binding.HistorySeeded = true
	binding.NeedsContext = true
	binding.ACPSessionID = ""
	binding.ACPSessionProvider = ""
	_ = SaveFeishuState(state)
}
