package detect

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/protocol"
)

//go:embed registry_snapshot.json
var registrySnapshotJSON []byte

const (
	catalogRefreshInterval = 24 * time.Hour
	catalogFetchTimeout    = 5 * time.Second
	catalogFetchLimit      = 2 << 20
	catalogCacheName       = "acp-catalog.json"
)

var (
	catalogURL    = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json"
	catalogClient = &http.Client{Timeout: catalogFetchTimeout}
	catalogMu     sync.Mutex
)

type RegistryBinary struct {
	Archive string            `json:"archive"`
	Cmd     string            `json:"cmd"`
	Sha256  string            `json:"sha256,omitempty"`
	Args    []string          `json:"args,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
}

type RegistryPackage struct {
	Package string            `json:"package"`
	Args    []string          `json:"args,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
}

type RegistryDistribution struct {
	Binary map[string]RegistryBinary `json:"binary,omitempty"`
	Npx    *RegistryPackage          `json:"npx,omitempty"`
	Uvx    *RegistryPackage          `json:"uvx,omitempty"`
}

type RegistryAgent struct {
	ID           string               `json:"id"`
	Name         string               `json:"name"`
	Version      string               `json:"version,omitempty"`
	Description  string               `json:"description,omitempty"`
	Repository   string               `json:"repository,omitempty"`
	Website      string               `json:"website,omitempty"`
	Icon         string               `json:"icon,omitempty"`
	Distribution RegistryDistribution `json:"distribution,omitempty"`
}

type RegistryDocument struct {
	Version string          `json:"version"`
	Agents  []RegistryAgent `json:"agents"`
}

type CatalogCache struct {
	FetchedAt int64           `json:"fetchedAt"`
	Version   string          `json:"version,omitempty"`
	Agents    []RegistryAgent `json:"agents"`
}

type CatalogEntry struct {
	ID                string
	RegistryID        string
	Name              string
	Description       string
	IconKey           string
	Website           string
	Repository        string
	DocsURL           string
	Source            string
	Mark              protocol.AgentMark
	PlatformSupported bool
	Profile           AgentProfile
}

var registryAliases = map[string]string{
	"claude-acp":         "claude",
	"codex-acp":          "codex",
	"github-copilot-cli": "copilot",
	"codebuddy-code":     "codebuddy",
	"qwen-code":          "qwen",
	"cursor":             "cursor",
	"opencode":           "opencode",
	"opencode-v2":        "opencode",
	"gemini":             "gemini",
	"qoder":              "qoder",
	"kimi":               "kimi",
}

func CatalogCachePath() string {
	return filepath.Join(paths.SidebarHome(), catalogCacheName)
}

func currentPlatformKey() string {
	arch := runtime.GOARCH
	switch arch {
	case "amd64":
		arch = "x86_64"
	case "arm64":
		arch = "aarch64"
	}
	return runtime.GOOS + "-" + arch
}

func validCatalogID(id string) bool {
	if id == "" || len(id) > 80 {
		return false
	}
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			continue
		}
		return false
	}
	return true
}

func canonicalRegistryID(entry RegistryAgent) string {
	id := strings.ToLower(strings.TrimSpace(entry.ID))
	if mapped := registryAliases[id]; mapped != "" {
		return mapped
	}
	return id
}

func safeDocsURL(agent RegistryAgent) string {
	for _, raw := range []string{agent.Website, agent.Repository} {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		u, err := url.Parse(raw)
		if err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" {
			return raw
		}
	}
	return ""
}

func commandBase(value string) string {
	value = strings.TrimSpace(strings.ReplaceAll(value, "\\", "/"))
	if value == "" {
		return ""
	}
	base := path.Base(value)
	base = strings.TrimSuffix(strings.ToLower(base), ".exe")
	base = strings.TrimSuffix(base, ".cmd")
	base = strings.TrimSuffix(base, ".bat")
	return base
}

func packageCommandBase(pkg string) string {
	pkg = strings.TrimSpace(pkg)
	if pkg == "" {
		return ""
	}
	base := path.Base(strings.ReplaceAll(pkg, "\\", "/"))
	if at := strings.Index(base, "@"); at > 0 {
		base = base[:at]
	}
	return commandBase(base)
}

func appendLaunch(launches []Launch, args []string, commands ...string) []Launch {
	seen := map[string]bool{}
	for _, item := range launches {
		seen[item.Command+"\x00"+strings.Join(item.Args, "\x00")] = true
	}
	for _, raw := range commands {
		command := strings.TrimSpace(raw)
		if command == "" {
			continue
		}
		key := command + "\x00" + strings.Join(args, "\x00")
		if seen[key] {
			continue
		}
		seen[key] = true
		launches = append(launches, Launch{Command: command, Args: append([]string(nil), args...)})
	}
	return launches
}

func registryProfile(canonical string, entry RegistryAgent) AgentProfile {
	var args []string
	var commands []string
	platform := currentPlatformKey()
	if binary, ok := entry.Distribution.Binary[platform]; ok {
		args = append([]string(nil), binary.Args...)
		if base := commandBase(binary.Cmd); base != "" {
			commands = append(commands, base)
		}
		if base := commandBase(entry.ID); base != "" {
			commands = append(commands, base)
		}
	}
	if pkg := entry.Distribution.Npx; pkg != nil {
		if len(args) == 0 {
			args = append([]string(nil), pkg.Args...)
		}
		commands = append(commands, packageCommandBase(pkg.Package), commandBase(entry.ID))
	}
	if pkg := entry.Distribution.Uvx; pkg != nil {
		if len(args) == 0 {
			args = append([]string(nil), pkg.Args...)
		}
		commands = append(commands, packageCommandBase(pkg.Package), commandBase(entry.ID))
	}
	if len(args) == 0 {
		args = []string{"acp"}
	}
	if len(commands) == 0 {
		commands = append(commands, commandBase(canonical))
	}
	launches := appendLaunch(nil, args, commands...)
	return AgentProfile{
		ID:           canonical,
		Name:         firstNonEmptyString(entry.Name, canonical),
		Mark:         "generic",
		Launches:     launches,
		Auth:         AuthKind{Type: "none"},
		ContextFiles: []string{"AGENTS.md"},
		Caps:         stdCaps(protocol.AgentCaps{}),
	}
}

func firstNonEmptyString(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func registryPlatformSupported(entry RegistryAgent) bool {
	if _, ok := entry.Distribution.Binary[currentPlatformKey()]; ok {
		return true
	}
	if entry.Distribution.Npx != nil || entry.Distribution.Uvx != nil {
		return true
	}
	// An entry with no distribution metadata is treated as unsupported rather than
	// advertising an install action we cannot verify for this platform.
	return false
}

func chooseRegistryEntries(agents []RegistryAgent) (map[string]RegistryAgent, []string) {
	chosen := map[string]RegistryAgent{}
	for _, entry := range agents {
		entry.ID = strings.ToLower(strings.TrimSpace(entry.ID))
		if !validCatalogID(entry.ID) {
			continue
		}
		canonical := canonicalRegistryID(entry)
		if !validCatalogID(canonical) {
			continue
		}
		existing, ok := chosen[canonical]
		if !ok || (existing.ID != canonical && entry.ID == canonical) {
			chosen[canonical] = entry
		}
	}
	ids := make([]string, 0, len(chosen))
	for id := range chosen {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return chosen, ids
}

// MergeCatalogEntries builds the catalog union from built-in profiles and registry
// entries. It is pure apart from profiles/registry input so tests can exercise aliases
// without network or filesystem access.
func MergeCatalogEntries(profiles []AgentProfile, agents []RegistryAgent) []CatalogEntry {
	registryByCanonical, order := chooseRegistryEntries(agents)
	used := map[string]bool{}
	entries := make([]CatalogEntry, 0, len(profiles)+len(order))
	for _, profile := range profiles {
		entry, ok := registryByCanonical[profile.ID]
		source := "builtin"
		registryID := ""
		description := ""
		iconKey := ""
		docsURL := ""
		website := ""
		repository := ""
		if ok {
			used[profile.ID] = true
			source = "official"
			registryID = entry.ID
			description = strings.TrimSpace(entry.Description)
			if strings.TrimSpace(entry.Icon) != "" {
				iconKey = entry.ID
			}
			docsURL = safeDocsURL(entry)
			website = entry.Website
			repository = entry.Repository
		}
		entries = append(entries, CatalogEntry{
			ID:                profile.ID,
			RegistryID:        registryID,
			Name:              profile.Name,
			Description:       description,
			IconKey:           iconKey,
			Website:           website,
			Repository:        repository,
			DocsURL:           docsURL,
			Source:            source,
			Mark:              profile.Mark,
			PlatformSupported: true,
			Profile:           profile,
		})
	}
	for _, canonical := range order {
		if used[canonical] {
			continue
		}
		entry := registryByCanonical[canonical]
		iconKey := ""
		if strings.TrimSpace(entry.Icon) != "" {
			iconKey = entry.ID
		}
		entries = append(entries, CatalogEntry{
			ID:                canonical,
			RegistryID:        entry.ID,
			Name:              firstNonEmptyString(entry.Name, canonical),
			Description:       strings.TrimSpace(entry.Description),
			IconKey:           iconKey,
			Website:           entry.Website,
			Repository:        entry.Repository,
			DocsURL:           safeDocsURL(entry),
			Source:            "official",
			Mark:              "generic",
			PlatformSupported: registryPlatformSupported(entry),
			Profile:           registryProfile(canonical, entry),
		})
	}
	return entries
}

func embeddedRegistry() RegistryDocument {
	var doc RegistryDocument
	_ = json.Unmarshal(registrySnapshotJSON, &doc)
	return doc
}

func readCatalogCache() (CatalogCache, bool) {
	raw, err := os.ReadFile(CatalogCachePath())
	if err != nil || len(raw) == 0 {
		return CatalogCache{}, false
	}
	var cache CatalogCache
	if json.Unmarshal(raw, &cache) != nil || len(cache.Agents) == 0 {
		return CatalogCache{}, false
	}
	return cache, true
}

func registryAgentsFromSource() []RegistryAgent {
	if cache, ok := readCatalogCache(); ok {
		return cache.Agents
	}
	return embeddedRegistry().Agents
}

func LoadCatalogEntries() []CatalogEntry {
	return MergeCatalogEntries(Profiles(), registryAgentsFromSource())
}

func CatalogProfiles() []AgentProfile {
	entries := LoadCatalogEntries()
	out := make([]AgentProfile, 0, len(entries))
	for _, entry := range entries {
		out = append(out, entry.Profile)
	}
	return out
}

func catalogProfileByID(id string) *AgentProfile {
	id = strings.TrimSpace(id)
	for _, entry := range LoadCatalogEntries() {
		if entry.ID == id {
			profile := entry.Profile
			return &profile
		}
	}
	return nil
}

func writeJSONAtomic(filePath string, value any) error {
	dir := filepath.Dir(filePath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".acp-catalog-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name)
	if _, err := tmp.Write(append(raw, '\n')); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(name, 0o600); err != nil {
		return err
	}
	return os.Rename(name, filePath)
}

// RefreshCatalog updates the shared per-plugin cache at most once per 24 hours
// unless force is set. A failed fetch keeps the previous cache/embedded snapshot.
func RefreshCatalog(force bool) (bool, error) {
	catalogMu.Lock()
	defer catalogMu.Unlock()
	if !force {
		if cache, ok := readCatalogCache(); ok && time.Since(time.UnixMilli(cache.FetchedAt)) < catalogRefreshInterval {
			return false, nil
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), catalogFetchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, catalogURL, nil)
	if err != nil {
		return false, err
	}
	res, err := catalogClient.Do(req)
	if err != nil {
		return false, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return false, fmt.Errorf("catalog fetch returned %s", res.Status)
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, catalogFetchLimit+1))
	if err != nil {
		return false, err
	}
	if len(body) > catalogFetchLimit {
		return false, errors.New("catalog response too large")
	}
	var doc RegistryDocument
	if err := json.Unmarshal(body, &doc); err != nil {
		return false, err
	}
	if len(doc.Agents) == 0 {
		return false, errors.New("catalog response has no agents")
	}
	clean := make([]RegistryAgent, 0, len(doc.Agents))
	for _, item := range doc.Agents {
		item.ID = strings.ToLower(strings.TrimSpace(item.ID))
		if !validCatalogID(item.ID) {
			continue
		}
		clean = append(clean, item)
	}
	if len(clean) == 0 {
		return false, errors.New("catalog response has no valid agents")
	}
	previous := registryAgentsFromSource()
	next := CatalogCache{
		FetchedAt: time.Now().UnixMilli(),
		Version:   doc.Version,
		Agents:    clean,
	}
	if err := writeJSONAtomic(CatalogCachePath(), next); err != nil {
		return false, err
	}
	before, _ := json.Marshal(previous)
	after, _ := json.Marshal(clean)
	return string(before) != string(after), nil
}

// DetectCatalogAgents returns the full catalog (installed and uninstalled) along with
// locally resolved launch records. It never downloads or executes commands.
func DetectCatalogAgents() ([]protocol.AgentInfo, []ResolvedAgent) {
	entries := LoadCatalogEntries()
	infos := make([]protocol.AgentInfo, 0, len(entries))
	resolved := make([]ResolvedAgent, 0, len(entries))
	seen := map[string]bool{}
	for _, entry := range entries {
		if seen[entry.ID] {
			continue
		}
		seen[entry.ID] = true
		info := protocol.AgentInfo{
			ID:                entry.ID,
			Name:              entry.Name,
			Mark:              entry.Mark,
			Caps:              entry.Profile.Caps,
			Installed:         false,
			Hint:              entry.Profile.LoginHint,
			Description:       entry.Description,
			Source:            entry.Source,
			IconKey:           entry.IconKey,
			DocsURL:           entry.DocsURL,
			PlatformSupported: entry.PlatformSupported,
		}
		if entry.PlatformSupported && len(entry.Profile.Launches) > 0 {
			if hit := resolveLaunch(entry.Profile, probeTimeout, map[string]bool{}); hit != nil {
				info.Installed = true
				info.Command = strings.TrimSpace(hit.Command + " " + strings.Join(hit.Args, " "))
				resolved = append(resolved, *hit)
			}
		}
		infos = append(infos, info)
	}
	return infos, resolved
}
