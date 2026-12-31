package host

import (
	"errors"
	"testing"

	"github.com/parksben/opensider/internal/protocol"
)

func TestAgentEnabledPrefs(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)

	h := &Host{lastAgents: []protocol.AgentInfo{
		{ID: "alpha", Name: "Alpha", Installed: true, PlatformSupported: true},
		{ID: "beta", Name: "Beta", Installed: true, PlatformSupported: true},
	}}
	if err := h.setAgentEnabled("alpha", false); err != nil {
		t.Fatal(err)
	}
	infos := decorateAgentInfos(h.lastAgents)
	if !infos[0].Disabled || infos[1].Disabled {
		t.Fatalf("unexpected disabled flags: %+v", infos)
	}
	if err := h.setAgentEnabled("beta", false); !errors.Is(err, errLastEnabledAgent) {
		t.Fatalf("err=%v, want errLastEnabledAgent", err)
	}
	if err := h.setAgentEnabled("alpha", true); err != nil {
		t.Fatal(err)
	}
	if decorateAgentInfos(h.lastAgents)[0].Disabled {
		t.Fatal("alpha should be enabled again")
	}
	if err := h.setAgentEnabled("beta", false); err != nil {
		t.Fatal(err)
	}
	reloaded := &Host{lastAgents: []protocol.AgentInfo{
		{ID: "alpha", Name: "Alpha", Installed: true, PlatformSupported: true},
		{ID: "beta", Name: "Beta", Installed: true, PlatformSupported: true},
	}}
	infos = decorateAgentInfos(reloaded.lastAgents)
	if infos[0].Disabled || !infos[1].Disabled {
		t.Fatalf("disabled preference did not persist: %+v", infos)
	}
	if enabled := enabledAgentInfos(infos); len(enabled) != 1 || enabled[0].ID != "alpha" {
		t.Fatalf("enabled agents = %+v", enabled)
	}
}
