package connectors

import (
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/secretstore"
)

const (
	KindBuiltin = "builtin"
	KindCustom  = "custom"

	IDFeishu = "feishu"
	IDMeegle = "meegle"
	IDGitHub = "github"
	IDGitLab = "gitlab"
	IDFigma  = "figma"

	FeishuMainSessionID = "feishu-main"
)

const productName = "opensider"

type Meta struct {
	ID          string
	Name        string
	Description string
	Icon        string
}

var builtinOrder = []string{IDFeishu, IDMeegle, IDGitHub, IDGitLab, IDFigma}

var builtinMeta = map[string]Meta{
	IDFeishu: {
		ID:          IDFeishu,
		Name:        "Feishu",
		Description: "Connect Feishu CLI, messages and group chats to OpenSider.",
		Icon:        IDFeishu,
	},
	IDMeegle: {
		ID:          IDMeegle,
		Name:        "Meegle",
		Description: "Work with Feishu Project (Meegle) work items and defects via Meegle CLI.",
		Icon:        IDMeegle,
	},
	IDGitHub: {
		ID:          IDGitHub,
		Name:        "GitHub",
		Description: "Let the Agent work with GitHub repositories, issues and pull requests.",
		Icon:        IDGitHub,
	},
	IDGitLab: {
		ID:          IDGitLab,
		Name:        "GitLab",
		Description: "Let the Agent work with GitLab projects, issues and merge requests.",
		Icon:        IDGitLab,
	},
	IDFigma: {
		ID:          IDFigma,
		Name:        "Figma",
		Description: "Read designs, files and comments from Figma.",
		Icon:        IDFigma,
	},
}

func BuiltinMeta(id string) (Meta, bool) {
	m, ok := builtinMeta[id]
	return m, ok
}

func builtinCredentialKeys(id string) []string {
	switch id {
	case IDFeishu:
		return []string{"appSecret"}
	case IDGitHub, IDGitLab, IDFigma:
		return []string{"token"}
	default:
		return nil
	}
}

func defaultConfig(id string) map[string]string {
	switch id {
	case IDGitLab:
		return map[string]string{"baseUrl": "https://gitlab.com"}
	case IDMeegle:
		return map[string]string{"host": "project.feishu.cn"}
	case IDFeishu:
		return map[string]string{"authMode": "managed", "permissionsOk": "0"}
	default:
		return map[string]string{}
	}
}

type Connector struct {
	ID             string            `json:"id"`
	Kind           string            `json:"kind"`
	Name           string            `json:"name,omitempty"`
	Description    string            `json:"description,omitempty"`
	Instructions   string            `json:"instructions,omitempty"`
	Icon           string            `json:"icon,omitempty"`
	Enabled        bool              `json:"enabled"`
	Config         map[string]string `json:"config,omitempty"`
	CredentialKeys []string          `json:"credentialKeys,omitempty"`
	CreatedAt      int64             `json:"createdAt,omitempty"`
	UpdatedAt      int64             `json:"updatedAt,omitempty"`
}

type View struct {
	ID             string            `json:"id"`
	Kind           string            `json:"kind"`
	Name           string            `json:"name"`
	Description    string            `json:"description"`
	Instructions   string            `json:"instructions,omitempty"`
	Icon           string            `json:"icon"`
	Enabled        bool              `json:"enabled"`
	Configured     bool              `json:"configured"`
	Config         map[string]string `json:"config"`
	CredentialKeys []string          `json:"credentialKeys,omitempty"`
	CredentialSet  map[string]bool   `json:"credentialSet,omitempty"`
	CreatedAt      int64             `json:"createdAt,omitempty"`
	UpdatedAt      int64             `json:"updatedAt,omitempty"`
}

type fileDoc struct {
	Version    int         `json:"version"`
	Connectors []Connector `json:"connectors"`
}

type Store struct {
	service    string
	configPath string
	dir        string
	secrets    *secretstore.Store
	mu         sync.Mutex
}

func NewStore() *Store {
	return NewStoreAt(productName, paths.ConnectorConfigPath(), paths.ConnectorsDir())
}

func NewStoreAt(service, configPath, dir string) *Store {
	return &Store{
		service:    service,
		configPath: configPath,
		dir:        dir,
		secrets:    secretstore.New(service, dir),
	}
}

func (s *Store) SecretBackend() string { return s.secrets.Backend() }

func (s *Store) SecretAccount(id, key string) string {
	return id + "/" + key
}

func (s *Store) SetSecret(id, key, value string) error {
	return s.secrets.Set(s.SecretAccount(id, key), value)
}

func (s *Store) HasSecret(id, key string) bool {
	return s.secrets.Has(s.SecretAccount(id, key))
}

func (s *Store) GetSecret(id, key string) (string, error) {
	return s.secrets.Get(s.SecretAccount(id, key))
}

func (s *Store) DeleteSecret(id, key string) error {
	return s.secrets.Delete(s.SecretAccount(id, key))
}

func (s *Store) loadDoc() (fileDoc, error) {
	raw, err := os.ReadFile(s.configPath)
	if errors.Is(err, os.ErrNotExist) {
		return s.seedDoc(), nil
	}
	if err != nil {
		return fileDoc{}, err
	}
	var doc fileDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		return fileDoc{}, fmt.Errorf("decode connectors config: %w", err)
	}
	byID := map[string]*Connector{}
	for i := range doc.Connectors {
		c := &doc.Connectors[i]
		if c.Config == nil {
			c.Config = map[string]string{}
		}
		byID[c.ID] = c
	}
	for _, id := range builtinOrder {
		meta := builtinMeta[id]
		c, ok := byID[id]
		if !ok {
			doc.Connectors = append(doc.Connectors, defaultBuiltin(id))
			continue
		}
		c.Kind = KindBuiltin
		c.Name = meta.Name
		c.Description = meta.Description
		c.Icon = meta.Icon
		c.Instructions = ""
		c.CredentialKeys = builtinCredentialKeys(id)
		for key, val := range defaultConfig(id) {
			if _, exists := c.Config[key]; !exists {
				c.Config[key] = val
			}
		}
		// Secrets never live in config.
		for _, key := range builtinCredentialKeys(id) {
			delete(c.Config, key)
		}
		delete(c.Config, "appSecret")
		delete(c.Config, "token")
	}
	sort.SliceStable(doc.Connectors, func(i, j int) bool {
		ai, aj := kindRank(doc.Connectors[i].Kind), kindRank(doc.Connectors[j].Kind)
		if ai != aj {
			return ai < aj
		}
		if doc.Connectors[i].Kind == KindBuiltin && doc.Connectors[j].Kind == KindBuiltin {
			return builtinRank(doc.Connectors[i].ID) < builtinRank(doc.Connectors[j].ID)
		}
		return doc.Connectors[i].CreatedAt < doc.Connectors[j].CreatedAt
	})
	doc.Version = 1
	return doc, nil
}

func kindRank(kind string) int {
	if kind == KindBuiltin {
		return 0
	}
	return 1
}

func builtinRank(id string) int {
	for i, item := range builtinOrder {
		if item == id {
			return i
		}
	}
	return len(builtinOrder)
}

func defaultBuiltin(id string) Connector {
	meta := builtinMeta[id]
	return Connector{
		ID:             id,
		Kind:           KindBuiltin,
		Name:           meta.Name,
		Description:    meta.Description,
		Icon:           meta.Icon,
		Config:         defaultConfig(id),
		CredentialKeys: builtinCredentialKeys(id),
	}
}

func (s *Store) seedDoc() fileDoc {
	doc := fileDoc{Version: 1}
	for _, id := range builtinOrder {
		doc.Connectors = append(doc.Connectors, defaultBuiltin(id))
	}
	return doc
}

func (s *Store) saveDoc(doc fileDoc) error {
	if err := os.MkdirAll(filepath.Dir(s.configPath), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(s.configPath, raw, 0o600)
}

func writeAtomic(path string, data []byte, mode os.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer func() { _ = os.Remove(name) }()
	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, path)
}

func (s *Store) List() ([]Connector, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	doc, err := s.loadDoc()
	if err != nil {
		return nil, err
	}
	return doc.Connectors, nil
}

func (s *Store) Get(id string) (*Connector, error) {
	list, err := s.List()
	if err != nil {
		return nil, err
	}
	for i := range list {
		if list[i].ID == id {
			c := list[i]
			return &c, nil
		}
	}
	return nil, os.ErrNotExist
}

func (s *Store) Views() ([]View, error) {
	list, err := s.List()
	if err != nil {
		return nil, err
	}
	views := make([]View, 0, len(list))
	for _, c := range list {
		views = append(views, s.ViewOf(c))
	}
	return views, nil
}

func (s *Store) ViewOf(c Connector) View {
	meta := Meta{ID: c.ID, Name: c.Name, Description: c.Description, Icon: c.Icon}
	if c.Kind == KindBuiltin {
		meta = builtinMeta[c.ID]
	}
	cfg := map[string]string{}
	for k, v := range c.Config {
		if isSensitiveKey(k) {
			continue
		}
		cfg[k] = v
	}
	credSet := map[string]bool{}
	for _, key := range c.CredentialKeys {
		credSet[key] = s.HasSecret(c.ID, key)
	}
	return View{
		ID:             c.ID,
		Kind:           c.Kind,
		Name:           meta.Name,
		Description:    meta.Description,
		Instructions:   c.Instructions,
		Icon:           meta.Icon,
		Enabled:        c.Enabled,
		Configured:     s.IsConfigured(c),
		Config:         cfg,
		CredentialKeys: append([]string(nil), c.CredentialKeys...),
		CredentialSet:  credSet,
		CreatedAt:      c.CreatedAt,
		UpdatedAt:      c.UpdatedAt,
	}
}

func isSensitiveKey(key string) bool {
	k := strings.ToLower(strings.TrimSpace(key))
	return strings.Contains(k, "secret") || strings.Contains(k, "token") || strings.Contains(k, "password") || strings.Contains(k, "apikey")
}

func (s *Store) IsConfigured(c Connector) bool {
	if c.Kind == KindCustom {
		if strings.TrimSpace(c.Name) == "" || strings.TrimSpace(c.Instructions) == "" {
			return false
		}
		for _, key := range c.CredentialKeys {
			if !s.HasSecret(c.ID, key) {
				return false
			}
		}
		return true
	}
	switch c.ID {
	case IDFeishu:
		return strings.TrimSpace(c.Config["profile"]) != "" &&
			strings.TrimSpace(c.Config["appId"]) != "" &&
			c.Config["authorized"] == "1"
	case IDMeegle:
		return strings.TrimSpace(c.Config["profile"]) != "" &&
			strings.TrimSpace(c.Config["host"]) != "" &&
			c.Config["authenticated"] == "1"
	case IDGitHub, IDGitLab, IDFigma:
		return s.HasSecret(c.ID, "token")
	}
	return false
}

func (s *Store) SetEnabled(id string, enabled bool) (*Connector, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	doc, err := s.loadDoc()
	if err != nil {
		return nil, err
	}
	for i := range doc.Connectors {
		c := &doc.Connectors[i]
		if c.ID != id {
			continue
		}
		if enabled && !s.IsConfigured(*c) {
			return nil, fmt.Errorf("connector %s is not configured", id)
		}
		c.Enabled = enabled
		c.UpdatedAt = time.Now().UnixMilli()
		if err := s.saveDoc(doc); err != nil {
			return nil, err
		}
		out := *c
		return &out, nil
	}
	return nil, os.ErrNotExist
}

var allowedConfigKeys = map[string]map[string]bool{
	IDFeishu: {
		"profile": true, "appId": true, "authMode": true, "ownerOpenId": true,
		"ownerName": true, "permissionsOk": true, "authorized": true, "permissionLink": true,
		"branded": true,
	},
	IDMeegle: {
		"host": true, "profile": true, "account": true, "authenticated": true,
	},
	IDGitHub: {},
	IDGitLab: {
		"baseUrl": true,
	},
	IDFigma: {},
}

func sanitizeFields(id string, fields map[string]string) map[string]string {
	allowed := allowedConfigKeys[id]
	out := map[string]string{}
	for key, value := range fields {
		if allowed == nil || !allowed[key] {
			continue
		}
		if isSensitiveKey(key) {
			continue
		}
		out[key] = strings.TrimSpace(value)
	}
	return out
}

func (s *Store) SaveBuiltin(id string, fields map[string]string, secrets map[string]string, clearSecrets []string, enabled *bool) (*Connector, error) {
	if _, ok := builtinMeta[id]; !ok {
		return nil, fmt.Errorf("unknown buildin connector %s", id)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	doc, err := s.loadDoc()
	if err != nil {
		return nil, err
	}
	for i := range doc.Connectors {
		c := &doc.Connectors[i]
		if c.ID != id {
			continue
		}
		wasConfigured := s.IsConfigured(*c)
		for key, value := range sanitizeFields(id, fields) {
			if id == IDGitLab && key == "baseUrl" && value != "" {
				if err := validateBaseURL(value); err != nil {
					return nil, err
				}
			}
			if id == IDMeegle && key == "host" && value != "" {
				if err := validateHost(value); err != nil {
					return nil, err
				}
			}
			c.Config[key] = value
		}
		validSecrets := map[string]bool{}
		for _, key := range builtinCredentialKeys(id) {
			validSecrets[key] = true
		}
		for key, value := range secrets {
			if !validSecrets[key] || value == "" {
				continue
			}
			if err := s.secrets.Set(s.SecretAccount(id, key), value); err != nil {
				return nil, err
			}
		}
		for _, key := range clearSecrets {
			if validSecrets[key] {
				if err := s.secrets.Delete(s.SecretAccount(id, key)); err != nil {
					return nil, err
				}
			}
		}
		if enabled != nil {
			if *enabled && !s.IsConfigured(*c) {
				return nil, fmt.Errorf("connector %s is not configured", id)
			}
			c.Enabled = *enabled
		} else if !wasConfigured && s.IsConfigured(*c) {
			c.Enabled = true
		}
		c.UpdatedAt = time.Now().UnixMilli()
		if err := s.saveDoc(doc); err != nil {
			return nil, err
		}
		out := *c
		return &out, nil
	}
	return nil, os.ErrNotExist
}

func (s *Store) UpdateConfig(id string, fields map[string]string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	doc, err := s.loadDoc()
	if err != nil {
		return err
	}
	for i := range doc.Connectors {
		c := &doc.Connectors[i]
		if c.ID != id {
			continue
		}
		for key, value := range sanitizeFields(id, fields) {
			c.Config[key] = strings.TrimSpace(value)
		}
		c.UpdatedAt = time.Now().UnixMilli()
		return s.saveDoc(doc)
	}
	return os.ErrNotExist
}

type CustomInput struct {
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Description    string            `json:"description"`
	Instructions   string            `json:"instructions"`
	Icon           string            `json:"icon"`
	CredentialKeys []string          `json:"credentialKeys"`
	Secrets        map[string]string `json:"secrets"`
	ClearSecrets   []string          `json:"clearSecrets"`
	Enabled        *bool             `json:"enabled"`
}

var credentialKeyPattern = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

const defaultCustomIcon = "🌿"

//go:embed custom_icons.json
var customIconsJSON []byte

func customIcon(raw string) string {
	var categories []struct {
		Icons []string `json:"icons"`
	}
	if json.Unmarshal(customIconsJSON, &categories) == nil {
		for _, category := range categories {
			for _, icon := range category.Icons {
				if strings.TrimSpace(raw) == icon {
					return icon
				}
			}
		}
	}
	return defaultCustomIcon
}

func (s *Store) SaveCustom(input CustomInput) (*Connector, error) {
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return nil, errors.New("connector name is required")
	}
	if len([]rune(name)) > 80 {
		return nil, errors.New("connector name is too long")
	}
	instructions := strings.TrimSpace(input.Instructions)
	if instructions == "" {
		return nil, errors.New("connector instructions are required")
	}
	var keys []string
	seen := map[string]bool{}
	for _, key := range input.CredentialKeys {
		key = strings.TrimSpace(key)
		if key == "" {
			continue
		}
		if !credentialKeyPattern.MatchString(key) {
			return nil, fmt.Errorf("invalid credential key %q", key)
		}
		if seen[strings.ToUpper(key)] {
			return nil, fmt.Errorf("duplicate credential key %q", key)
		}
		seen[strings.ToUpper(key)] = true
		keys = append(keys, key)
	}
	if len(keys) > 20 {
		return nil, errors.New("too many credential keys")
	}
	if len([]rune(instructions)) > 20000 {
		return nil, errors.New("connector instructions are too long")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	doc, err := s.loadDoc()
	if err != nil {
		return nil, err
	}
	id := strings.TrimSpace(input.ID)
	var existing *Connector
	for i := range doc.Connectors {
		c := &doc.Connectors[i]
		if c.ID != id {
			continue
		}
		if c.Kind != KindCustom {
			return nil, errors.New("builtin connectors cannot be edited")
		}
		existing = c
		break
	}
	wasConfigured := existing != nil && s.IsConfigured(*existing)
	if existing == nil {
		if id == "" {
			id = newCustomID()
		}
		if !customIDPattern.MatchString(id) {
			return nil, errors.New("invalid custom connector id")
		}
		now := time.Now().UnixMilli()
		doc.Connectors = append(doc.Connectors, Connector{
			ID:             id,
			Kind:           KindCustom,
			Name:           name,
			Description:    strings.TrimSpace(input.Description),
			Instructions:   instructions,
			Icon:           customIcon(input.Icon),
			CredentialKeys: keys,
			Config:         map[string]string{},
			CreatedAt:      now,
			UpdatedAt:      now,
			Enabled:        false,
		})
		existing = &doc.Connectors[len(doc.Connectors)-1]
	} else {
		oldKeys := map[string]bool{}
		for _, key := range existing.CredentialKeys {
			oldKeys[key] = true
		}
		existing.Name = name
		existing.Description = strings.TrimSpace(input.Description)
		existing.Instructions = instructions
		if strings.TrimSpace(input.Icon) != "" {
			existing.Icon = customIcon(input.Icon)
		} else {
			existing.Icon = customIcon(existing.Icon)
		}
		existing.CredentialKeys = keys
		existing.UpdatedAt = time.Now().UnixMilli()
		newKeys := map[string]bool{}
		for _, key := range keys {
			newKeys[key] = true
		}
		for key := range oldKeys {
			if !newKeys[key] {
				_ = s.secrets.Delete(s.SecretAccount(id, key))
			}
		}
	}
	validKeys := map[string]bool{}
	for _, key := range keys {
		validKeys[key] = true
	}
	for key, value := range input.Secrets {
		if !validKeys[key] || value == "" {
			continue
		}
		if err := s.secrets.Set(s.SecretAccount(id, key), value); err != nil {
			return nil, err
		}
	}
	for _, key := range input.ClearSecrets {
		if validKeys[key] {
			_ = s.secrets.Delete(s.SecretAccount(id, key))
		}
	}
	configured := strings.TrimSpace(existing.Name) != "" && strings.TrimSpace(existing.Instructions) != ""
	if configured {
		for _, key := range keys {
			if !s.secrets.Has(s.SecretAccount(id, key)) {
				configured = false
				break
			}
		}
	}
	if input.Enabled != nil {
		existing.Enabled = *input.Enabled
	} else if !wasConfigured && configured {
		existing.Enabled = true
	}
	if existing.Enabled {
		for _, key := range keys {
			if !s.secrets.Has(s.SecretAccount(id, key)) {
				existing.Enabled = false
				return nil, fmt.Errorf("credential %s is required", key)
			}
		}
	}
	if err := s.saveDoc(doc); err != nil {
		return nil, err
	}
	out := *existing
	return &out, nil
}

func (s *Store) DeleteCustom(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	doc, err := s.loadDoc()
	if err != nil {
		return err
	}
	for i := range doc.Connectors {
		if doc.Connectors[i].ID != id {
			continue
		}
		if doc.Connectors[i].Kind != KindCustom {
			return errors.New("builtin connectors cannot be deleted")
		}
		for _, key := range doc.Connectors[i].CredentialKeys {
			_ = s.secrets.Delete(s.SecretAccount(id, key))
		}
		doc.Connectors = append(doc.Connectors[:i], doc.Connectors[i+1:]...)
		return s.saveDoc(doc)
	}
	return os.ErrNotExist
}

func validateBaseURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return errors.New("base URL must be an http(s) URL")
	}
	if u.User != nil {
		return errors.New("base URL must not contain credentials")
	}
	return nil
}

func validateHost(raw string) error {
	host := strings.TrimSpace(raw)
	if host == "" {
		return errors.New("host is required")
	}
	if strings.Contains(host, "://") || strings.ContainsAny(host, " /?#@") {
		return errors.New("host must be a plain hostname")
	}
	u, err := url.Parse("https://" + host)
	if err != nil || u.Hostname() == "" {
		return errors.New("invalid host")
	}
	return nil
}

var customIDPattern = regexp.MustCompile(`^custom-[a-f0-9]{8,32}$`)

func newCustomID() string {
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("custom-%d", time.Now().UnixNano())
	}
	return "custom-" + hex.EncodeToString(buf)
}

// EnabledEntries returns enabled and configured connectors in stable order.
func (s *Store) EnabledEntries() ([]Connector, error) {
	list, err := s.List()
	if err != nil {
		return nil, err
	}
	var out []Connector
	for _, c := range list {
		if c.Enabled && s.IsConfigured(c) {
			out = append(out, c)
		}
	}
	return out, nil
}
