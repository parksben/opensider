package workspace

import (
	"os"
	"strings"
	"testing"

	"github.com/parksben/opensider/internal/paths"
)

func TestAgentsMDForOSInjectsPlatformGuidance(t *testing.T) {
	if !strings.Contains(agentsMDTemplate, permissionsGuidanceMarker) {
		t.Fatal("agents.md template is missing the permissions guidance marker")
	}
	cases := []struct {
		goos  string
		want  []string
		avoid []string
	}{
		{
			goos:  "darwin",
			want:  []string{"## System permissions", "OpenSider Permission Helper.app", "TCC", "System Settings", "drag"},
			avoid: []string{"UAC", "xdg-desktop-portal"},
		},
		{
			goos:  "windows",
			want:  []string{"## System permissions", "open microphone", "UAC", "global privacy"},
			avoid: []string{"OpenSider Permission Helper.app", "xdg-desktop-portal"},
		},
		{
			goos:  "linux",
			want:  []string{"## System permissions", "xdg-desktop-portal", "Wayland", "ydotool", "PipeWire"},
			avoid: []string{"OpenSider Permission Helper.app", "UAC"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.goos, func(t *testing.T) {
			got := agentsMDForOS(tc.goos)
			if strings.Contains(got, permissionsGuidanceMarker) {
				t.Fatal("guidance marker was not replaced")
			}
			for _, want := range tc.want {
				if !strings.Contains(got, want) {
					t.Errorf("missing %q", want)
				}
			}
			for _, avoid := range tc.avoid {
				if strings.Contains(got, avoid) {
					t.Errorf("unexpected %q", avoid)
				}
			}
		})
	}
}

func TestEnsureWritesPlatformGuidanceToWorkspaceInstructions(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	Ensure()
	agents, err := os.ReadFile(paths.AgentsMDPath())
	if err != nil {
		t.Fatal(err)
	}
	claude, err := os.ReadFile(paths.ClaudeMDPath())
	if err != nil {
		t.Fatal(err)
	}
	if string(agents) != string(claude) {
		t.Fatal("AGENTS.md and CLAUDE.md diverged")
	}
	if !strings.Contains(string(agents), "## System permissions") {
		t.Fatal("permissions guidance was not written")
	}
	if !strings.Contains(string(agents), "OpenSider automatically collects files created or changed under `outputs/`") {
		t.Fatal("automatic artifact collection guidance was not written")
	}
	if strings.Contains(string(agents), "reportArtifacts") {
		t.Fatal("workspace instructions must not ask the Agent to call reportArtifacts")
	}
	for _, want := range []string{
		"## Local code repositories",
		"another Agent task is working on the same project",
		"prefer creating a separate `git worktree` with its own branch",
		"ask the user to confirm whether to commit and merge",
	} {
		if !strings.Contains(string(agents), want) {
			t.Fatalf("workspace instructions missing worktree guidance %q", want)
		}
	}
	tools, err := os.ReadFile(paths.ToolsPath())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(tools), `"version": 17`) {
		t.Fatal("tools.json version was not bumped to 17")
	}
	if strings.Contains(string(tools), "reportArtifacts") {
		t.Fatal("tools.json must not advertise reportArtifacts")
	}
}
