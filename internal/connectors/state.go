package connectors

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

type FeishuBinding struct {
	HistorySeeded      bool              `json:"historySeeded,omitempty"`
	HistoryRevision    int64             `json:"historyRevision,omitempty"`
	ModeID             string            `json:"modeId,omitempty"`
	Policy             string            `json:"policy,omitempty"`
	AvailableModes     []string          `json:"availableModes,omitempty"`
	ChatID             string            `json:"chatId"`
	Name               string            `json:"name"`
	SessionID          string            `json:"sessionId"`
	Origin             string            `json:"origin"` // session | bridge | external
	CanDissolve        bool              `json:"canDissolve,omitempty"`
	Cwd                string            `json:"cwd,omitempty"`
	ProviderID         string            `json:"providerId,omitempty"`
	ModelID            string            `json:"modelId,omitempty"`
	OptionValues       map[string]string `json:"optionValues,omitempty"`
	ConfigRevision     int64             `json:"configRevision,omitempty"`
	ACPSessionID       string            `json:"acpSessionId,omitempty"`
	ACPSessionProvider string            `json:"acpSessionProvider,omitempty"`
	NeedsContext       bool              `json:"needsContext,omitempty"`
	RespondToAll       bool              `json:"respondToAll"`
	RespondToOthers    bool              `json:"respondToOthers"`
	MemberCount        int               `json:"memberCount"`
	Humans             []string          `json:"humans,omitempty"`
	HumanNames         map[string]string `json:"humanNames,omitempty"`
	Bots               []string          `json:"bots,omitempty"`
	MultiUserNotified  bool              `json:"multiUserNotified"`
	MembersCheckedAt   int64             `json:"membersCheckedAt"`
	CreatedAt          int64             `json:"createdAt"`
	UpdatedAt          int64             `json:"updatedAt"`
	LastCompletedAt    int64             `json:"lastCompletedAt,omitempty"`
}

type FeishuState struct {
	MainHistoryRevision    int64                     `json:"mainHistoryRevision,omitempty"`
	MainModeID             string                    `json:"mainModeId,omitempty"`
	MainPolicy             string                    `json:"mainPolicy,omitempty"`
	MainAvailableModes     []string                  `json:"mainAvailableModes,omitempty"`
	OwnerOpenID            string                    `json:"ownerOpenId,omitempty"`
	OwnerName              string                    `json:"ownerName,omitempty"`
	MainChatID             string                    `json:"mainChatId,omitempty"`
	MainWelcomeSent        bool                      `json:"mainWelcomeSent"`
	MainProviderID         string                    `json:"mainProviderId,omitempty"`
	MainModelID            string                    `json:"mainModelId,omitempty"`
	MainOptionValues       map[string]string         `json:"mainOptionValues,omitempty"`
	MainConfigRevision     int64                     `json:"mainConfigRevision,omitempty"`
	MainACPSessionID       string                    `json:"mainAcpSessionId,omitempty"`
	MainACPSessionProvider string                    `json:"mainAcpSessionProvider,omitempty"`
	MainNeedsContext       bool                      `json:"mainNeedsContext,omitempty"`
	MainLastNoticeID       string                    `json:"mainLastNoticeId,omitempty"`
	MainCwd                string                    `json:"mainCwd,omitempty"`
	Bindings               map[string]*FeishuBinding `json:"bindings"`
	// PanelRevisions tracks branch revisions of panel-only conversations. They share the
	// daemon conversation runtime with bound sessions but never reach Feishu.
	PanelRevisions map[string]int64 `json:"panelRevisions,omitempty"`
	// PanelConfigs holds the desired configuration of panel-only conversations so agent
	// driven switches and `sessions config` work without a Feishu binding.
	PanelConfigs map[string]*PanelSessionConfig `json:"panelConfigs,omitempty"`
}

// PanelSessionConfig is the daemon-owned desired configuration for a panel-only session.
type PanelSessionConfig struct {
	SessionID      string            `json:"sessionId"`
	ProviderID     string            `json:"providerId,omitempty"`
	ModelID        string            `json:"modelId,omitempty"`
	OptionValues   map[string]string `json:"optionValues,omitempty"`
	ModeID         string            `json:"modeId,omitempty"`
	Policy         string            `json:"policy,omitempty"`
	AvailableModes []string          `json:"availableModes,omitempty"`
	ConfigRevision int64             `json:"configRevision,omitempty"`
	UpdatedAt      int64             `json:"updatedAt,omitempty"`
}

type JournalAttachment struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

type JournalMessage struct {
	ID          string              `json:"id"`
	Role        string              `json:"role"`
	Text        string              `json:"text"`
	Attachments []JournalAttachment `json:"attachments,omitempty"`
	Sender      string              `json:"sender,omitempty"`
	Source      string              `json:"source,omitempty"`
	CreatedAt   string              `json:"createdAt"`
}

type JournalEvent struct {
	Type               string              `json:"type"`
	ID                 string              `json:"id,omitempty"`
	Role               string              `json:"role,omitempty"`
	Text               string              `json:"text,omitempty"`
	Attachments        []JournalAttachment `json:"attachments,omitempty"`
	Sender             string              `json:"sender,omitempty"`
	Source             string              `json:"source,omitempty"`
	CreatedAt          string              `json:"createdAt,omitempty"`
	SessionID          string              `json:"sessionId,omitempty"`
	ACPSessionID       string              `json:"acpSessionId,omitempty"`
	ACPSessionProvider string              `json:"acpSessionProvider,omitempty"`
	ProviderID         string              `json:"providerId,omitempty"`
	ModelID            string              `json:"modelId,omitempty"`
	Cwd                string              `json:"cwd,omitempty"`
	ChatID             string              `json:"chatId,omitempty"`
	Bindings           []FeishuBinding     `json:"bindings,omitempty"`
	RemovedChatIDs     []string            `json:"removedChatIds,omitempty"`
}

var journalMu sync.Mutex

func feishuStatePath() string { return filepath.Join(paths.ConnectorFeishuDir(), "state.json") }

func LoadFeishuState() (*FeishuState, error) {
	state := &FeishuState{Bindings: map[string]*FeishuBinding{}, PanelRevisions: map[string]int64{}}
	raw, err := os.ReadFile(feishuStatePath())
	if errors.Is(err, os.ErrNotExist) {
		return state, nil
	}
	if err != nil {
		return nil, err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return state, nil
	}
	if err := json.Unmarshal(raw, state); err != nil {
		return nil, err
	}
	if state.Bindings == nil {
		state.Bindings = map[string]*FeishuBinding{}
	}
	if state.PanelRevisions == nil {
		state.PanelRevisions = map[string]int64{}
	}
	for _, binding := range state.Bindings {
		if binding != nil && !binding.CanDissolve && (binding.Origin == "session" || binding.Origin == "bridge") {
			binding.CanDissolve = true
		}
	}
	return state, nil
}

func SaveFeishuState(state *FeishuState) error {
	if err := os.MkdirAll(paths.ConnectorFeishuDir(), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(feishuStatePath(), raw, 0o600)
}

// SortedBindings returns bindings in a deterministic order: most recently
// completed conversation first, then the remaining binding timestamps and chat id.
func SortedBindings(state *FeishuState) []FeishuBinding {
	if state == nil {
		return []FeishuBinding{}
	}
	out := make([]FeishuBinding, 0, len(state.Bindings))
	for _, binding := range state.Bindings {
		if binding != nil {
			out = append(out, *binding)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.LastCompletedAt != b.LastCompletedAt {
			return a.LastCompletedAt > b.LastCompletedAt
		}
		if a.UpdatedAt != b.UpdatedAt {
			return a.UpdatedAt > b.UpdatedAt
		}
		if a.CreatedAt != b.CreatedAt {
			return a.CreatedAt > b.CreatedAt
		}
		return a.ChatID < b.ChatID
	})
	return out
}

func BindingBySession(state *FeishuState, sessionID string) *FeishuBinding {
	if state == nil {
		return nil
	}
	for _, binding := range state.Bindings {
		if binding.SessionID == sessionID {
			return binding
		}
	}
	return nil
}

func BindingByChat(state *FeishuState, chatID string) *FeishuBinding {
	if state == nil || state.Bindings == nil {
		return nil
	}
	return state.Bindings[chatID]
}

func feishuGroupSessionID(chatID string) string {
	chatID = strings.TrimSpace(chatID)
	if chatID == "" {
		return ""
	}
	return "feishu-group-" + chatID
}

func RemoveBinding(state *FeishuState, chatID string) *FeishuBinding {
	if state == nil || state.Bindings == nil {
		return nil
	}
	binding := state.Bindings[chatID]
	delete(state.Bindings, chatID)
	return binding
}

// DetachBindingFromSession converts a Feishu group binding into an external group
// binding after its local session is removed. Group metadata and robot response
// settings are preserved; session-specific routing fields are cleared.
func DetachBindingFromSession(state *FeishuState, binding *FeishuBinding) *FeishuBinding {
	if state == nil || binding == nil {
		return nil
	}
	if state.Bindings == nil {
		state.Bindings = map[string]*FeishuBinding{}
	}
	binding.Origin = "external"
	binding.SessionID = feishuGroupSessionID(binding.ChatID)
	binding.Cwd = ""
	binding.ProviderID = ""
	binding.ModelID = ""
	binding.OptionValues = nil
	binding.ACPSessionID = ""
	binding.ACPSessionProvider = ""
	binding.UpdatedAt = time.Now().UnixMilli()
	state.Bindings[binding.ChatID] = binding
	return binding
}

var journalIDPattern = regexp.MustCompile(`[^A-Za-z0-9._-]+`)

// JournalSessionIDs lists every conversation journal stored on disk. Panel-only and
// Feishu-bound conversations share the same journal directory.
func JournalSessionIDs() []string {
	entries, err := os.ReadDir(paths.ConnectorJournalDir())
	if err != nil {
		return nil
	}
	ids := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".jsonl") {
			continue
		}
		ids = append(ids, strings.TrimSuffix(entry.Name(), ".jsonl"))
	}
	return ids
}

func journalPath(sessionID string) string {
	safe := journalIDPattern.ReplaceAllString(strings.TrimSpace(sessionID), "_")
	if safe == "" {
		safe = "unknown"
	}
	return filepath.Join(paths.ConnectorJournalDir(), safe+".jsonl")
}

func AppendJournal(sessionID string, event JournalEvent) error {
	if strings.TrimSpace(sessionID) == "" {
		return errors.New("session id is required")
	}
	if event.CreatedAt == "" {
		event.CreatedAt = time.Now().Format(time.RFC3339)
	}
	if event.ID == "" && event.Type == "message" {
		event.ID = newJournalID()
	}
	raw, err := json.Marshal(event)
	if err != nil {
		return err
	}
	journalMu.Lock()
	defer journalMu.Unlock()
	if err := os.MkdirAll(paths.ConnectorJournalDir(), 0o700); err != nil {
		return err
	}
	file, err := os.OpenFile(journalPath(sessionID), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer file.Close()
	if _, err := file.Write(append(raw, '\n')); err != nil {
		return err
	}
	return nil
}

func ReadJournal(sessionID string) ([]JournalEvent, error) {
	file, err := os.Open(journalPath(sessionID))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	var events []JournalEvent
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 0, 64*1024), 4<<20)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var event JournalEvent
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			continue
		}
		events = append(events, event)
	}
	return events, scanner.Err()
}

func ClearJournal(sessionID string) error {
	journalMu.Lock()
	defer journalMu.Unlock()
	err := os.Remove(journalPath(sessionID))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// RewindJournal removes fromMessageID and every journal event after it, keeping
// earlier events intact. It returns the events that remain.
func RewindJournal(sessionID, fromMessageID string) ([]JournalEvent, error) {
	if strings.TrimSpace(fromMessageID) == "" {
		return nil, errors.New("message id is required")
	}
	journalMu.Lock()
	defer journalMu.Unlock()
	path := journalPath(sessionID)
	file, err := os.Open(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, errors.New("message not found in journal")
		}
		return nil, err
	}
	var kept []JournalEvent
	found := false
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 0, 64*1024), 8<<20)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var event JournalEvent
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			continue
		}
		if event.Type == "message" && event.ID == fromMessageID {
			found = true
			break
		}
		kept = append(kept, event)
	}
	scanErr := scanner.Err()
	_ = file.Close()
	if scanErr != nil {
		return nil, scanErr
	}
	if !found {
		return nil, errors.New("message not found in journal")
	}
	var buf bytes.Buffer
	for _, event := range kept {
		raw, err := json.Marshal(event)
		if err != nil {
			return nil, err
		}
		buf.Write(raw)
		buf.WriteByte('\n')
	}
	if err := os.MkdirAll(paths.ConnectorJournalDir(), 0o700); err != nil {
		return nil, err
	}
	if err := writeAtomic(path, buf.Bytes(), 0o600); err != nil {
		return nil, err
	}
	return kept, nil
}

const (
	journalContextMaxChars     = 20000
	journalContextMessageChars = 4000
)

// BuildJournalContext renders retained journal messages into a compact
// User/Assistant transcript for a fresh ACP session after a checkpoint rewind.
func BuildJournalContext(events []JournalEvent, excludeMessageID string) string {
	exclude := map[string]bool{}
	if trimmed := strings.TrimSpace(excludeMessageID); trimmed != "" {
		exclude[trimmed] = true
		exclude[trimmed+"-assistant"] = true
	}
	blocks := make([]string, 0, len(events))
	for _, event := range events {
		if event.Type != "message" {
			continue
		}
		if event.Role != "user" && event.Role != "assistant" {
			continue
		}
		if strings.HasPrefix(event.ID, "welcome-") || exclude[event.ID] {
			continue
		}
		text := strings.TrimSpace(event.Text)
		if len(event.Attachments) > 0 {
			lines := make([]string, 0, len(event.Attachments))
			for _, item := range event.Attachments {
				lines = append(lines, fmt.Sprintf("%s (%s)", item.Name, item.Path))
			}
			if text != "" {
				text += "\n"
			}
			text += "[Attachments]\n- " + strings.Join(lines, "\n- ")
		}
		if text == "" {
			continue
		}
		label := "User"
		if event.Role == "assistant" {
			label = "Assistant"
		}
		blocks = append(blocks, label+": "+truncateRunes(text, journalContextMessageChars))
	}
	if len(blocks) == 0 {
		return ""
	}
	kept := make([]string, 0, len(blocks))
	used := 0
	for index := len(blocks) - 1; index >= 0; index-- {
		block := blocks[index]
		extra := 0
		if len(kept) > 0 {
			extra = 2
		}
		if len(kept) > 0 && used+extra+len(block) > journalContextMaxChars {
			break
		}
		kept = append(kept, block)
		used += extra + len(block)
	}
	for left, right := 0, len(kept)-1; left < right; left, right = left+1, right-1 {
		kept[left], kept[right] = kept[right], kept[left]
	}
	return strings.Join(kept, "\n\n")
}

func truncateRunes(text string, limit int) string {
	if limit <= 0 {
		return text
	}
	runes := []rune(text)
	if len(runes) <= limit {
		return text
	}
	return string(runes[:limit]) + "…"
}

func newJournalID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return "msg-" + time.Now().Format("20060102150405.000000000")
	}
	return "feishu-" + hex.EncodeToString(buf)
}

type processedDoc struct {
	IDs []string `json:"ids"`
}

func processedPath() string { return filepath.Join(paths.ConnectorFeishuDir(), "processed.json") }

// MarkProcessed returns true when the id has already been processed.
func MarkProcessed(id string) bool {
	if strings.TrimSpace(id) == "" {
		return false
	}
	journalMu.Lock()
	defer journalMu.Unlock()
	doc := processedDoc{}
	if raw, err := os.ReadFile(processedPath()); err == nil {
		_ = json.Unmarshal(raw, &doc)
	}
	for _, existing := range doc.IDs {
		if existing == id {
			return true
		}
	}
	doc.IDs = append(doc.IDs, id)
	if len(doc.IDs) > 2000 {
		doc.IDs = doc.IDs[len(doc.IDs)-2000:]
	}
	raw, err := json.Marshal(doc)
	if err == nil {
		_ = os.MkdirAll(paths.ConnectorFeishuDir(), 0o700)
		_ = writeAtomic(processedPath(), raw, 0o600)
	}
	return false
}

func ClearFeishuRuntimeData(sessionIDs []string) {
	for _, id := range sessionIDs {
		_ = ClearJournal(id)
	}
	_ = os.Remove(processedPath())
}
