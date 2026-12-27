package connectors

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

type FeishuBinding struct {
	ChatID             string   `json:"chatId"`
	Name               string   `json:"name"`
	SessionID          string   `json:"sessionId"`
	Origin             string   `json:"origin"` // session | bridge
	Cwd                string   `json:"cwd,omitempty"`
	ProviderID         string   `json:"providerId,omitempty"`
	ModelID            string   `json:"modelId,omitempty"`
	ACPSessionID       string   `json:"acpSessionId,omitempty"`
	ACPSessionProvider string   `json:"acpSessionProvider,omitempty"`
	RespondToAll       bool     `json:"respondToAll"`
	MemberCount        int      `json:"memberCount"`
	Humans             []string `json:"humans,omitempty"`
	Bots               []string `json:"bots,omitempty"`
	MultiUserNotified  bool     `json:"multiUserNotified"`
	MembersCheckedAt   int64    `json:"membersCheckedAt"`
	CreatedAt          int64    `json:"createdAt"`
	UpdatedAt          int64    `json:"updatedAt"`
}

type FeishuState struct {
	OwnerOpenID            string                    `json:"ownerOpenId,omitempty"`
	OwnerName              string                    `json:"ownerName,omitempty"`
	MainChatID             string                    `json:"mainChatId,omitempty"`
	MainWelcomeSent        bool                      `json:"mainWelcomeSent"`
	MainProviderID         string                    `json:"mainProviderId,omitempty"`
	MainModelID            string                    `json:"mainModelId,omitempty"`
	MainACPSessionID       string                    `json:"mainAcpSessionId,omitempty"`
	MainACPSessionProvider string                    `json:"mainAcpSessionProvider,omitempty"`
	MainCwd                string                    `json:"mainCwd,omitempty"`
	Bindings               map[string]*FeishuBinding `json:"bindings"`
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
	state := &FeishuState{Bindings: map[string]*FeishuBinding{}}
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

func RemoveBinding(state *FeishuState, chatID string) *FeishuBinding {
	if state == nil || state.Bindings == nil {
		return nil
	}
	binding := state.Bindings[chatID]
	delete(state.Bindings, chatID)
	return binding
}

var journalIDPattern = regexp.MustCompile(`[^A-Za-z0-9._-]+`)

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
