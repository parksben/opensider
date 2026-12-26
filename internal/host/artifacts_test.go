package host

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/protocol"
)

func TestSettlePageCommandOnlyOnce(t *testing.T) {
	h := &Host{
		pageCommandTimers:  map[string]*time.Timer{},
		pageCommandSettled: map[string]bool{},
	}
	if !h.settlePageCommand("cmd_1") {
		t.Fatal("first settle should succeed")
	}
	if h.settlePageCommand("cmd_1") {
		t.Fatal("duplicate settle should be ignored")
	}
}

func TestArmPageCommandTimeoutCanSettle(t *testing.T) {
	h := &Host{
		pageCommandTimers:  map[string]*time.Timer{},
		pageCommandSettled: map[string]bool{},
	}
	h.armPageCommandTimeout(protocol.BrowserCommand{ID: "cmd_2", Method: "getReadable"})
	if !h.settlePageCommand("cmd_2") {
		t.Fatal("result should settle a pending page command")
	}
	if h.settlePageCommand("cmd_2") {
		t.Fatal("timeout must not settle after a result")
	}
}

func writeOutputFile(t *testing.T, rel string, body string, mod time.Time) string {
	t.Helper()
	path := filepath.Join(paths.OutputsDir(), rel)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if !mod.IsZero() {
		if err := os.Chtimes(path, mod, mod); err != nil {
			t.Fatal(err)
		}
	}
	return path
}

func TestSnapshotOutputsDetectsOnlyVisibleChangedRegularFiles(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	base := time.Now().Add(-time.Minute)
	keep := writeOutputFile(t, "keep.md", "one", base)
	removed := writeOutputFile(t, "removed.md", "gone", base)
	writeOutputFile(t, ".hidden.md", "secret", base)
	writeOutputFile(t, ".cache/nested.md", "hidden dir", base)
	outside := filepath.Join(t.TempDir(), "outside.md")
	if err := os.WriteFile(outside, []byte("outside"), 0o644); err != nil {
		t.Fatal(err)
	}
	symlink := filepath.Join(paths.OutputsDir(), "link.md")
	if err := os.Symlink(outside, symlink); err != nil {
		t.Logf("symlink unavailable: %v", err)
	}

	before := snapshotOutputs()
	if _, ok := before[keep]; !ok {
		t.Fatal("visible output file should be tracked")
	}
	for _, hidden := range []string{filepath.Join(paths.OutputsDir(), ".hidden.md"), filepath.Join(paths.OutputsDir(), ".cache", "nested.md")} {
		if _, ok := before[hidden]; ok {
			t.Fatalf("hidden output should be skipped: %s", hidden)
		}
	}
	if _, ok := before[symlink]; ok {
		t.Fatal("symlink output should be skipped")
	}

	modified := writeOutputFile(t, "keep.md", "one changed", base.Add(time.Second))
	added := writeOutputFile(t, "sub/new.md", "new", base.Add(2*time.Second))
	if err := os.Remove(removed); err != nil {
		t.Fatal(err)
	}

	after := snapshotOutputs()
	changed := changedOutputFiles(before, after)
	if len(changed) != 2 {
		t.Fatalf("changed = %v, want only modified and added files", changed)
	}
	if changed[0] != added || changed[1] != modified {
		t.Fatalf("changed order = %v, want newest first %v then %v", changed, added, modified)
	}
}

func TestAutoArtifactTurnCollectsNewOutputs(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	h := &Host{}
	runtime := &acpRuntime{}
	turn := h.startAutoArtifactTurn(runtime)
	path := writeOutputFile(t, "report.md", "# Report", time.Now())
	items := h.collectAutoArtifacts(runtime, turn)
	if len(items) != 1 || items[0].Path != path || items[0].Name != "report.md" {
		t.Fatalf("items = %#v, want the new output file", items)
	}
}

func TestCollectAutoArtifactsCapsAtLimitNewestFirst(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	base := time.Now().Add(-time.Hour)
	for i := 0; i < autoArtifactLimit+5; i++ {
		writeOutputFile(t, filepath.Join("bulk", fmt.Sprintf("%02d.md", i)), "x", base.Add(time.Duration(i)*time.Second))
	}
	h := &Host{}
	items := h.collectAutoArtifacts(&acpRuntime{}, autoArtifactTurn{seq: 0})
	if len(items) != autoArtifactLimit {
		t.Fatalf("len(items) = %d, want %d", len(items), autoArtifactLimit)
	}
	if items[0].Name != "34.md" || items[len(items)-1].Name != "05.md" {
		t.Fatalf("items = %q..%q, want newest 30 files (34.md..05.md)", items[0].Name, items[len(items)-1].Name)
	}
}

func TestOverlappedTurnOnlyReportsMentionedOutputs(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	base := time.Now().Add(-time.Minute)
	mentioned := writeOutputFile(t, "reports/keep.md", "keep", base)
	other := writeOutputFile(t, "reports/other.md", "other", base.Add(time.Second))
	h := &Host{}
	runtime := &acpRuntime{prompting: true}

	// Explicit overlap from the start only keeps files mentioned by this turn's tool calls.
	turn := autoArtifactTurn{overlapped: true, seq: 0}
	runtime.turnMentions = []string{"edited outputs/reports/keep.md"}
	items := h.collectAutoArtifacts(runtime, turn)
	if len(items) != 1 || items[0].Path != mentioned {
		t.Fatalf("items = %#v, want only %s (other=%s)", items, mentioned, other)
	}

	// Absolute-path mentions also match.
	turn = autoArtifactTurn{overlapped: true, seq: 0}
	runtime.turnMentions = []string{"wrote " + strings.ToLower(filepath.ToSlash(mentioned))}
	items = h.collectAutoArtifacts(runtime, turn)
	if len(items) != 1 || items[0].Path != mentioned {
		t.Fatalf("absolute mention items = %#v, want %s", items, mentioned)
	}

	// A concurrent prompt that started after this turn began is detected via promptGen.
	turn = h.startAutoArtifactTurn(runtime)
	h.mu.Lock()
	h.promptGen++
	h.mu.Unlock()
	runtime.turnMentions = []string{"nothing matching"}
	if items = h.collectAutoArtifacts(runtime, turn); len(items) != 0 {
		t.Fatalf("ambiguous concurrent outputs must be skipped, got %#v", items)
	}
}

func TestNoteToolCallRecordsTurnMentionsOnlyWhilePrompting(t *testing.T) {
	h := &Host{}
	runtime := &acpRuntime{prompting: true}
	h.noteToolCall(runtime, map[string]any{
		"title":    "Edit file",
		"rawInput": map[string]any{"file_path": "/tmp/Outputs/Plan.MD"},
	})
	if len(runtime.turnMentions) != 1 || !strings.Contains(runtime.turnMentions[0], "/tmp/outputs/plan.md") {
		t.Fatalf("turnMentions = %#v, want flattened lowercased path", runtime.turnMentions)
	}
	runtime.prompting = false
	h.noteToolCall(runtime, map[string]any{"title": "Edit", "rawInput": map[string]any{"file_path": "/tmp/other.md"}})
	if len(runtime.turnMentions) != 1 {
		t.Fatalf("idle tool calls must not add turn mentions: %#v", runtime.turnMentions)
	}
}
