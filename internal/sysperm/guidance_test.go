package sysperm

import (
	"strings"
	"testing"
)

func TestPromptGuidanceIsPlatformSpecificAndSingleLine(t *testing.T) {
	cli := `"/tmp/opensider-vscode-host" permissions`
	cases := []struct {
		goos  string
		want  []string
		avoid []string
	}{
		{
			goos:  "darwin",
			want:  []string{"OpenSider Permission Helper.app", "ensure", "run --", "TCC", "System Settings", "granting again"},
			avoid: []string{"UAC", "xdg-desktop-portal"},
		},
		{
			goos:  "windows",
			want:  []string{"global privacy", "open microphone", "UAC", "status"},
			avoid: []string{"OpenSider Permission Helper.app", "xdg-desktop-portal"},
		},
		{
			goos:  "linux",
			want:  []string{"xdg-desktop-portal", "X11", "Wayland", "ydotool", "PipeWire", "status"},
			avoid: []string{"OpenSider Permission Helper.app", "UAC"},
		},
		{
			goos: "freebsd",
			want: []string{"not available"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.goos, func(t *testing.T) {
			got := PromptGuidance(tc.goos, cli)
			if !strings.HasPrefix(got, "[System permissions] ") {
				t.Fatalf("missing prefix: %q", got)
			}
			if !strings.HasSuffix(got, "\n\n") {
				t.Fatalf("missing trailing blank line: %q", got)
			}
			body := strings.TrimSuffix(got, "\n\n")
			if strings.ContainsAny(body, "\r\n") {
				t.Fatalf("prompt guidance must stay on one line: %q", got)
			}
			if tc.goos != "freebsd" && !strings.Contains(body, cli) {
				t.Fatalf("guidance does not include CLI %q: %q", cli, got)
			}
			for _, want := range tc.want {
				if !strings.Contains(body, want) {
					t.Errorf("missing %q in %q", want, body)
				}
			}
			for _, avoid := range tc.avoid {
				if strings.Contains(body, avoid) {
					t.Errorf("unexpected %q in %q", avoid, body)
				}
			}
		})
	}
}

func TestWorkspaceGuidanceIsPlatformSpecific(t *testing.T) {
	cli := "~/.opensider/runtime/opensider permissions"
	cases := []struct {
		goos  string
		want  []string
		avoid []string
	}{
		{
			goos:  "darwin",
			want:  []string{"## System permissions", "OpenSider Permission Helper.app", "drag", "System Settings", "TCC", "ensure", "run --"},
			avoid: []string{"UAC", "xdg-desktop-portal", "Wayland"},
		},
		{
			goos:  "windows",
			want:  []string{"## System permissions", "open microphone", "UAC", "run --"},
			avoid: []string{"OpenSider Permission Helper.app", "xdg-desktop-portal", "Wayland"},
		},
		{
			goos:  "linux",
			want:  []string{"## System permissions", "xdg-desktop-portal", "Wayland", "X11", "ydotool", "PipeWire", "run --"},
			avoid: []string{"OpenSider Permission Helper.app", "UAC"},
		},
		{
			goos: "freebsd",
			want: []string{"## System permissions", "not available"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.goos, func(t *testing.T) {
			got := WorkspaceGuidance(tc.goos, cli)
			if tc.goos != "freebsd" && !strings.Contains(got, cli) {
				t.Fatalf("workspace guidance does not include CLI %q: %q", cli, got)
			}
			for _, want := range tc.want {
				if !strings.Contains(got, want) {
					t.Errorf("missing %q in %q", want, got)
				}
			}
			for _, avoid := range tc.avoid {
				if strings.Contains(got, avoid) {
					t.Errorf("unexpected %q in %q", avoid, got)
				}
			}
		})
	}
}

func TestDefaultCLIPerPlatform(t *testing.T) {
	if got := DefaultCLI("darwin"); got != "~/.opensider/runtime/opensider permissions" {
		t.Fatalf("darwin CLI = %q", got)
	}
	if got := DefaultCLI("linux"); got != "~/.opensider/runtime/opensider permissions" {
		t.Fatalf("linux CLI = %q", got)
	}
	if got := DefaultCLI("windows"); !strings.Contains(got, `%USERPROFILE%\.opensider\runtime\opensider.exe permissions`) {
		t.Fatalf("windows CLI = %q", got)
	}
}
