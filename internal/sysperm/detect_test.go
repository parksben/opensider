package sysperm

import (
	"reflect"
	"testing"
)

func TestCapabilitiesForUpdateIgnoresNonExecuteAndEditTools(t *testing.T) {
	update := map[string]any{
		"sessionUpdate": "tool_call",
		"kind":          "edit",
		"title":         "Write script",
		"rawInput": map[string]any{
			"command": "osascript -e 'tell application \"System Events\" to keystroke \"a\"'",
		},
	}
	// rawInput.command still identifies a shell command even if a provider labels the tool oddly.
	if got := CapabilitiesForUpdate(update); !reflect.DeepEqual(got, []Capability{Accessibility, Automation}) {
		t.Fatalf("edit-with-command = %v", got)
	}
	editOnly := map[string]any{
		"sessionUpdate": "tool_call",
		"kind":          "edit",
		"rawInput":      map[string]any{"content": "osascript -e 'tell application \"System Events\" to keystroke \"a\"'"},
	}
	if got := CapabilitiesForUpdate(editOnly); len(got) != 0 {
		t.Fatalf("editOnly = %v, want none", got)
	}
	updateOnly := map[string]any{
		"sessionUpdate": "tool_call_update",
		"rawInput":      map[string]any{"command": "screencapture -x out.png"},
	}
	if got := CapabilitiesForUpdate(updateOnly); len(got) != 0 {
		t.Fatalf("tool_call_update = %v, want none", got)
	}
}

func TestDetectCapabilitiesForRecordingCommands(t *testing.T) {
	cases := []struct {
		name    string
		command string
		want    []Capability
	}{
		{"screen capture", "screencapture -x /tmp/shot.png", []Capability{Screen}},
		{"screen and mic", `ffmpeg -f avfoundation -i "0:0" -t 5 out.mp4`, []Capability{Microphone, Screen}},
		{"audio only", `ffmpeg -f avfoundation -i ":0" -t 5 out.wav`, []Capability{Microphone}},
		{"video only", `ffmpeg -f avfoundation -i "0:none" -t 5 out.mp4`, []Capability{Screen}},
		{"x11 screen", "ffmpeg -f x11grab -i :0.0 out.mkv", []Capability{Screen}},
		{"audio record", "arecord -f cd out.wav", []Capability{Microphone}},
		{"automation", "osascript -e 'tell application \"Finder\" to activate'", []Capability{Automation}},
		{
			"accessibility and automation",
			`osascript -e 'tell application "System Events" to keystroke "k"'`,
			[]Capability{Accessibility, Automation},
		},
		{"unrelated command", "git status --short", nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := detectCapabilities(tc.command)
			if len(got) == 0 && len(tc.want) == 0 {
				return
			}
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("detectCapabilities(%q) = %v, want %v", tc.command, got, tc.want)
			}
		})
	}
}

func TestCapabilitiesForUpdateReadsCommandArrays(t *testing.T) {
	update := map[string]any{
		"sessionUpdate": "tool_call",
		"kind":          "execute",
		"rawInput":      map[string]any{"command": []any{"osascript", "-e", "tell application \"Finder\" to activate"}},
	}
	if got := CapabilitiesForUpdate(update); !reflect.DeepEqual(got, []Capability{Automation}) {
		t.Fatalf("array command = %v, want automation", got)
	}
}

func TestParseCapabilities(t *testing.T) {
	got, err := ParseCapabilities([]string{"screen,microphone", "screen"})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, []Capability{Microphone, Screen}) {
		t.Fatalf("ParseCapabilities = %v", got)
	}
	if _, err := ParseCapabilities([]string{"bogus"}); err == nil {
		t.Fatal("expected unknown capability error")
	}
}
