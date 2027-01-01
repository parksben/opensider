package detect

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestRegistrySnapshotParsesDistributionSchema(t *testing.T) {
	doc := embeddedRegistry()
	if len(doc.Agents) < 40 {
		t.Fatalf("embedded snapshot has %d agents, want at least 40", len(doc.Agents))
	}
	var binary, npx, uvx int
	for _, agent := range doc.Agents {
		if len(agent.Distribution.Binary) > 0 {
			binary++
		}
		if agent.Distribution.Npx != nil {
			npx++
		}
		if agent.Distribution.Uvx != nil {
			uvx++
		}
		if agent.ID == "claude-acp" {
			if agent.Distribution.Binary[currentPlatformKey()].Cmd == "" {
				t.Fatalf("claude-acp missing current-platform cmd")
			}
		}
	}
	if binary == 0 || npx == 0 || uvx == 0 {
		t.Fatalf("distribution coverage binary=%d npx=%d uvx=%d", binary, npx, uvx)
	}
}

func TestMergeCatalogAliasesAndBuiltins(t *testing.T) {
	agents := []RegistryAgent{
		{ID: "claude-acp", Name: "Claude Agent", Description: "Claude", Icon: "https://example.com/claude.svg", Repository: "https://example.com/claude", Distribution: RegistryDistribution{Binary: map[string]RegistryBinary{currentPlatformKey(): {Cmd: "./claude-agent-acp", Args: []string{"acp"}}}}},
		{ID: "codex-acp", Name: "Codex", Distribution: RegistryDistribution{Npx: &RegistryPackage{Package: "@acp/codex-acp@1", Args: []string{"acp"}}}},
		{ID: "github-copilot-cli", Name: "GitHub Copilot", Distribution: RegistryDistribution{Npx: &RegistryPackage{Package: "@github/copilot@1", Args: []string{"--acp"}}}},
		{ID: "amp-acp", Name: "Amp", Description: "Amp agent", Icon: "https://example.com/amp.svg", Website: "https://example.com/amp", Distribution: RegistryDistribution{Binary: map[string]RegistryBinary{currentPlatformKey(): {Cmd: "./amp-acp"}}}},
		{ID: "weird/../id", Name: "Bad"},
	}
	entries := MergeCatalogEntries(Profiles(), agents)
	byID := map[string]CatalogEntry{}
	for _, entry := range entries {
		if _, exists := byID[entry.ID]; exists {
			t.Fatalf("duplicate catalog id %q", entry.ID)
		}
		byID[entry.ID] = entry
	}
	for _, id := range []string{"claude", "codex", "copilot", "hermes", "amp-acp"} {
		if _, ok := byID[id]; !ok {
			t.Fatalf("catalog missing %q; ids=%v", id, keysOf(byID))
		}
	}
	if byID["claude"].Source != "official" || byID["claude"].RegistryID != "claude-acp" || byID["claude"].DocsURL != "https://example.com/claude" {
		t.Fatalf("claude alias metadata = %+v", byID["claude"])
	}
	if byID["amp-acp"].Source != "official" || byID["amp-acp"].IconKey != "amp-acp" {
		t.Fatalf("amp catalog metadata = %+v", byID["amp-acp"])
	}
	if byID["hermes"].Source != "builtin" {
		t.Fatalf("hermes should remain builtin: %+v", byID["hermes"])
	}
	if _, exists := byID["weird/../id"]; exists {
		t.Fatal("invalid registry id must be dropped")
	}
}

func TestRefreshCatalogHonorsTTLAndKeepsLastGood(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	var calls atomic.Int32
	fail := atomic.Bool{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if fail.Load() {
			http.Error(w, "down", http.StatusBadGateway)
			return
		}
		_, _ = w.Write([]byte(`{"version":"test","agents":[{"id":"amp-acp","name":"Amp","icon":"https://example.com/a.svg","distribution":{"binary":{"` + currentPlatformKey() + `":{"cmd":"./amp-acp"}}}}]}`))
	}))
	defer server.Close()
	oldURL, oldClient := catalogURL, catalogClient
	catalogURL, catalogClient = server.URL, server.Client()
	defer func() { catalogURL, catalogClient = oldURL, oldClient }()

	changed, err := RefreshCatalog(true)
	if err != nil || !changed {
		t.Fatalf("first refresh changed=%v err=%v", changed, err)
	}
	if calls.Load() != 1 {
		t.Fatalf("calls=%d want 1", calls.Load())
	}
	changed, err = RefreshCatalog(false)
	if err != nil || changed || calls.Load() != 1 {
		t.Fatalf("cached refresh changed=%v err=%v calls=%d", changed, err, calls.Load())
	}
	fail.Store(true)
	if _, err := RefreshCatalog(true); err == nil {
		t.Fatal("expected fetch failure")
	}
	var cache CatalogCache
	raw, err := os.ReadFile(CatalogCachePath())
	if err != nil {
		t.Fatal(err)
	}
	if err := jsonUnmarshalForTest(raw, &cache); err != nil {
		t.Fatal(err)
	}
	if len(cache.Agents) != 1 || cache.Agents[0].ID != "amp-acp" {
		t.Fatalf("last-good cache lost: %+v", cache)
	}
	if cache.FetchedAt <= 0 || time.Since(time.UnixMilli(cache.FetchedAt)) > time.Minute {
		t.Fatalf("fetchedAt=%d", cache.FetchedAt)
	}
}

func TestCatalogAgentResolvesLocallyAndPersists(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	bin := filepath.Join(home, ".local", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(bin, "amp-acp")
	if err := os.WriteFile(exe, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	hit := ResolveProfile("amp-acp")
	if hit == nil || hit.Profile.ID != "amp-acp" || hit.Command != exe {
		t.Fatalf("resolved=%+v want amp-acp at %s", hit, exe)
	}
	raw, err := os.ReadFile(resolvedStorePath())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), "amp-acp") {
		t.Fatalf("persisted resolved store missing amp-acp: %s", raw)
	}
}

func TestCatalogProfileNeverInvokesNpx(t *testing.T) {
	entry := RegistryAgent{
		ID:   "example-agent",
		Name: "Example",
		Distribution: RegistryDistribution{
			Npx: &RegistryPackage{Package: "@example/agent@1.2.3", Args: []string{"--acp"}},
		},
	}
	profile := registryProfile("example-agent", entry)
	if len(profile.Launches) == 0 {
		t.Fatal("expected local command candidates")
	}
	for _, launch := range profile.Launches {
		if launch.Command == "npx" || launch.Command == "uvx" {
			t.Fatalf("must never launch package runner: %+v", launch)
		}
		if launch.Command != "agent" && launch.Command != "example-agent" {
			t.Fatalf("unexpected candidate %+v", launch)
		}
	}
}

func keysOf(m map[string]CatalogEntry) []string {
	out := make([]string, 0, len(m))
	for key := range m {
		out = append(out, key)
	}
	return out
}

func jsonUnmarshalForTest(raw []byte, out any) error {
	return json.Unmarshal(raw, out)
}

func TestResolvedCacheValidatesExecutableAndCleansPersistedEntries(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	ForgetResolved([]string{"amp-acp"})
	t.Cleanup(func() { ForgetResolved([]string{"amp-acp"}) })
	bin := filepath.Join(home, ".local", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(bin, "amp-acp")
	if err := os.WriteFile(exe, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if hit := ResolveProfile("amp-acp"); hit == nil || hit.Command != exe {
		t.Fatalf("initial resolve = %+v, want %s", hit, exe)
	}
	if CachedResolved("amp-acp") == nil {
		t.Fatal("expected cached resolved agent")
	}
	if err := os.Remove(exe); err != nil {
		t.Fatal(err)
	}
	if hit := CachedResolved("amp-acp"); hit != nil {
		t.Fatalf("stale cache survived executable removal: %+v", hit)
	}
	raw, err := os.ReadFile(resolvedStorePath())
	if err == nil && strings.Contains(string(raw), `"amp-acp"`) {
		t.Fatalf("stale persisted resolved entry survived: %s", raw)
	}
	infos, _ := DetectCatalogAgents()
	for _, info := range infos {
		if info.ID == "amp-acp" {
			if info.Installed {
				t.Fatal("catalog still reports removed agent as installed")
			}
			break
		}
	}
	if err := os.WriteFile(exe, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if hit := ResolveProfile("amp-acp"); hit == nil || hit.Command != exe {
		t.Fatalf("reinstalled resolve = %+v, want %s", hit, exe)
	}
}

func TestForgetResolvedKeepsUnknownProviders(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	bin := filepath.Join(home, ".local", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(bin, "custom-provider")
	if err := os.WriteFile(exe, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	RememberResolved(ResolvedAgent{Profile: AgentProfile{ID: "custom-provider"}, Command: exe})
	t.Cleanup(func() { ForgetResolved([]string{"custom-provider"}) })
	ForgetResolved([]string{"amp-acp"})
	if CachedResolved("custom-provider") == nil {
		t.Fatal("unknown provider cache entry was removed")
	}
}
