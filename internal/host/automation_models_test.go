package host

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/parksben/opensider/internal/detect"
)

func TestListAutomationModelsRefreshBypassesCache(t *testing.T) {
	setupHostConfigHome(t)
	if _, err := exec.LookPath("python3"); err != nil {
		t.Skip("python3 is not available")
	}
	dir := t.TempDir()
	modelsFile := filepath.Join(dir, "models.txt")
	if err := os.WriteFile(modelsFile, []byte("m1 - One\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	script := filepath.Join(dir, "fake-models.py")
	body := fmt.Sprintf("#!/usr/bin/env python3\nprint(open(%q).read().strip())\n", modelsFile)
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	providerID := "test-automation-models-refresh"
	detect.RememberResolved(detect.ResolvedAgent{
		Profile: detect.AgentProfile{ID: providerID, Name: "Test", ListModels: "agent-models"},
		Command: script,
	})
	automationModelsMu.Lock()
	delete(automationModelsCache, providerID)
	automationModelsMu.Unlock()
	t.Cleanup(func() {
		automationModelsMu.Lock()
		delete(automationModelsCache, providerID)
		automationModelsMu.Unlock()
	})

	first, err := listAutomationModels(providerID, false)
	if err != nil || len(first) != 1 || first[0].ID != "m1" {
		t.Fatalf("initial models = %#v, err=%v", first, err)
	}
	if err := os.WriteFile(modelsFile, []byte("m2 - Two\nm3 - Three\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cached, err := listAutomationModels(providerID, false)
	if err != nil || len(cached) != 1 || cached[0].ID != "m1" {
		t.Fatalf("cached models should stay cached = %#v, err=%v", cached, err)
	}
	fresh, err := listAutomationModels(providerID, true)
	if err != nil || len(fresh) != 2 || fresh[0].ID != "m2" || fresh[1].ID != "m3" {
		t.Fatalf("refresh should bypass cache = %#v, err=%v", fresh, err)
	}
	if err := os.WriteFile(modelsFile, []byte(""), 0o644); err != nil {
		t.Fatal(err)
	}
	fallback, err := listAutomationModels(providerID, true)
	if err != nil || len(fallback) != 2 || fallback[1].ID != "m3" {
		t.Fatalf("empty refresh must keep previous models = %#v, err=%v", fallback, err)
	}
}
