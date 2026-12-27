package host

import (
	"os"
	"strings"
	"testing"

	"github.com/parksben/opensider/internal/connectors"
	"github.com/parksben/opensider/internal/paths"
)

func TestSessionPromptPreambleListsRegularSessions(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("USERPROFILE", os.Getenv("HOME"))
	if err := os.MkdirAll(paths.SidebarHome(), 0o755); err != nil {
		t.Fatal(err)
	}
	raw := `{"version":1,"sessions":[` +
		`{"id":"feishu-main","feishuMain":true,"title":"Feishu main"},` +
		`{"id":"s-1","title":"Plan trip","updatedAt":"2026-12-27T10:00:00Z"},` +
		`{"id":"s-2","title":"","updatedAt":"2026-12-27T09:00:00Z","archivedAt":"2026-12-27T09:30:00Z"}]}`
	if err := os.WriteFile(paths.UIStatePath(), []byte(raw), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := connectors.SaveFeishuState(&connectors.FeishuState{
		Bindings: map[string]*connectors.FeishuBinding{
			"oc_1": {ChatID: "oc_1", SessionID: "s-1", Name: "Trip group"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	got := sessionPromptPreamble()
	for _, want := range []string{"### Current regular sessions", "`s-1` — Plan trip", "Feishu group: Trip group", "`s-2` — (untitled)", "archived"} {
		if !strings.Contains(got, want) {
			t.Fatalf("preamble missing %q:\n%s", want, got)
		}
	}
	if strings.Contains(got, "`feishu-main`") {
		t.Fatalf("main session must be excluded:\n%s", got)
	}
	skill := connectors.SessionSkill("")
	for _, want := range []string{"## OpenSider sessions", "sessions list", "sessions create --title"} {
		if !strings.Contains(skill, want) {
			t.Fatalf("session skill missing %q:\n%s", want, skill)
		}
	}
}
