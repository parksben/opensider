package host

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/detect"
)

func writeFakeCatalogCLI(t *testing.T, home string) string {
	t.Helper()
	bin := filepath.Join(home, ".local", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(bin, "amp-acp")
	if err := os.WriteFile(exe, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return exe
}

func agentInstalled(h *Host, id string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, item := range h.lastAgents {
		if item.ID == id {
			return item.Installed
		}
	}
	return false
}

func TestScanAgentsRefreshesAfterCLIRemoval(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	detect.ForgetResolved([]string{"amp-acp"})
	t.Cleanup(func() { detect.ForgetResolved([]string{"amp-acp"}) })
	exe := writeFakeCatalogCLI(t, home)
	h := &Host{}
	if err := h.scanAgents(); err != nil {
		t.Fatal(err)
	}
	if !agentInstalled(h, "amp-acp") {
		t.Fatal("expected amp-acp to be detected as installed")
	}
	if err := os.Remove(exe); err != nil {
		t.Fatal(err)
	}
	if err := h.scanAgents(); err != nil {
		t.Fatal(err)
	}
	if agentInstalled(h, "amp-acp") {
		t.Fatal("removed amp-acp must be reported as uninstalled")
	}
	if detect.CachedResolved("amp-acp") != nil {
		t.Fatal("resolved cache kept stale amp-acp entry")
	}
	writeFakeCatalogCLI(t, home)
	if err := h.scanAgents(); err != nil {
		t.Fatal(err)
	}
	if !agentInstalled(h, "amp-acp") {
		t.Fatal("reinstalled amp-acp should be detected again")
	}
}

func TestHelloRefreshesStaleAgentCatalog(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	detect.ForgetResolved([]string{"amp-acp"})
	t.Cleanup(func() { detect.ForgetResolved([]string{"amp-acp"}) })
	exe := writeFakeCatalogCLI(t, home)
	h := &Host{}
	if err := h.scanAgents(); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(exe); err != nil {
		t.Fatal(err)
	}
	h.mu.Lock()
	h.lastAgentsAt = time.Now().Add(-agentScanTTL - time.Second)
	h.mu.Unlock()
	if err := h.dispatch("hello", map[string]any{}); err != nil {
		t.Fatal(err)
	}
	if agentInstalled(h, "amp-acp") {
		t.Fatal("stale hello should have triggered a fresh agent scan")
	}
}
