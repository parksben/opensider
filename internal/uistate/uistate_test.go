package uistate

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSaveRefusesEmptyOverwrite(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	rich := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{
				"id": "s1",
				"messages": []any{
					map[string]any{"id": "m1", "role": "user", "content": []any{}},
				},
			},
		},
	}
	if err := Save(rich); err != nil {
		t.Fatal(err)
	}
	if err := Save(map[string]any{"version": 1, "sessions": []any{}}); err != nil {
		t.Fatal(err)
	}
	got, ok := LoadMap()
	if !ok || !HasHistory(got) {
		t.Fatal("empty save wiped history")
	}
}

func TestSaveCreatesFile(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	state := map[string]any{
		"version": 1,
		"locale":  "en",
		"sessions": []any{
			map[string]any{"id": "s1", "acpSessionId": "acp-1", "messages": []any{}},
		},
	}
	if err := Save(state); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(home, ".opensider", "ui-state.json")); err != nil {
		t.Fatal(err)
	}
	index := readIndex(t, filepath.Join(home, ".opensider", "ui-state.json"))
	if _, ok := sessionList(index["sessions"])[0]["messages"]; ok {
		t.Fatal("ui-state.json still carries messages")
	}
	body := readIndex(t, filepath.Join(home, ".opensider", "sessions", "s1.json"))
	if body["id"] != "s1" {
		t.Fatalf("session file id: %v", body["id"])
	}
}

func TestInlineHistoryIsBackedUpThenSplit(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	path := filepath.Join(home, ".opensider", "ui-state.json")
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{
				"id": "legacy",
				"messages": []any{
					map[string]any{"id": "m1", "role": "user"},
					map[string]any{"id": "m2", "role": "assistant"},
				},
			},
		},
	})
	if err := os.WriteFile(path, raw, 0o644); err != nil {
		t.Fatal(err)
	}
	got, ok := LoadMap()
	if !ok {
		t.Fatal("load failed")
	}
	if messages := sessionList(got["sessions"])[0]["messages"].([]any); len(messages) != 2 {
		t.Fatalf("legacy messages: %d", len(messages))
	}
	index := readIndex(t, path)
	if _, ok := sessionList(index["sessions"])[0]["messages"]; ok {
		t.Fatal("legacy file was not rewritten as an index")
	}
	entries, _ := os.ReadDir(filepath.Dir(path))
	var backup bool
	for _, entry := range entries {
		if strings.Contains(entry.Name(), "ui-state.json.sessions-backup-") {
			backup = true
		}
	}
	if !backup {
		t.Fatal("the inline history was not backed up before the split")
	}
}

func TestUnchangedTranscriptIsNotRewritten(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	state := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{"id": "s1", "updatedAt": "2026-01-01T00:00:00Z", "acpSessionId": "acp-1", "messages": []any{map[string]any{"id": "m1"}}},
		},
	}
	if err := Save(state); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(home, ".opensider", "sessions", "s1.json")
	info, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	old := info.ModTime()
	time.Sleep(20 * time.Millisecond)
	if err := Save(state); err != nil {
		t.Fatal(err)
	}
	info, err = os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if !info.ModTime().Equal(old) {
		t.Fatal("an unchanged session file was rewritten")
	}
}

func readIndex(t *testing.T, path string) map[string]any {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestArchivedSessionKeepsTranscriptOnDisk(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	file := filepath.Join(home, ".opensider", "sessions", "s1.json")
	state := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{
				"id":        "s1",
				"updatedAt": "2026-01-01T00:00:00Z",
				"messages":  []any{map[string]any{"id": "m1", "role": "user"}},
			},
		},
	}
	if err := Save(state); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}

	archived := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{
				"id":         "s1",
				"updatedAt":  "2026-01-01T00:00:00Z",
				"archivedAt": "2026-02-01T00:00:00Z",
				"messages":   []any{},
			},
		},
	}
	if err := Save(archived); err != nil {
		t.Fatal(err)
	}

	// The index carries the archive flag, but the panel must not get the old body back.
	got, ok := LoadMap()
	if !ok {
		t.Fatal("load failed")
	}
	session := sessionList(got["sessions"])[0]
	if str(session["archivedAt"]) == "" {
		t.Fatal("archivedAt missing from the index")
	}
	if messages, _ := session["messages"].([]any); len(messages) != 0 {
		t.Fatalf("archived session was rehydrated: %d messages", len(messages))
	}

	after, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(before) {
		t.Fatal("archiving overwrote the transcript file")
	}
	body, ok := ReadSessionBody("s1")
	if !ok {
		t.Fatal("archived body is not readable")
	}
	if messages, _ := body["messages"].([]any); len(messages) != 1 {
		t.Fatalf("archived body messages: %d", len(messages))
	}
}

func TestArchiveSessionsMovesBodyOutOfTheIndex(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	file := filepath.Join(home, ".opensider", "sessions", "s1.json")
	state := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{
				"id":        "s1",
				"updatedAt": "2026-01-01T00:00:00Z",
				"messages":  []any{map[string]any{"id": "m1", "role": "user"}},
			},
			map[string]any{
				"id":        "s2",
				"updatedAt": "2026-01-02T00:00:00Z",
				"messages":  []any{map[string]any{"id": "m2", "role": "user"}},
			},
		},
	}
	if err := Save(state); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	// A session whose body never reached the disk must be refused, not archived.
	if err := os.Remove(filepath.Join(home, ".opensider", "sessions", "s2.json")); err != nil {
		t.Fatal(err)
	}

	archivedAt, archived, skipped, err := ArchiveSessions([]string{"s1", "s2"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if archivedAt == "" {
		t.Fatal("no archive timestamp")
	}
	if len(archived) != 1 || archived[0] != "s1" {
		t.Fatalf("archived = %v", archived)
	}
	if len(skipped) != 1 || skipped[0] != "s2" {
		t.Fatalf("skipped = %v", skipped)
	}

	got, ok := LoadMap()
	if !ok {
		t.Fatal("load failed")
	}
	byID := map[string]map[string]any{}
	for _, session := range sessionList(got["sessions"]) {
		byID[str(session["id"])] = session
	}
	if str(byID["s1"]["archivedAt"]) != archivedAt {
		t.Fatal("s1 is not archived in the index")
	}
	if messages, _ := byID["s1"]["messages"].([]any); len(messages) != 0 {
		t.Fatalf("s1 body stayed in the index: %d messages", len(messages))
	}
	if str(byID["s2"]["archivedAt"]) != "" {
		t.Fatal("s2 was archived without a body file")
	}
	after, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(before) {
		t.Fatal("archiving overwrote the transcript file")
	}
	if _, ok := ReadSessionBody("s1"); !ok {
		t.Fatal("archived body is not readable")
	}

	// An idempotent retry must still check the file: if it is gone, the panel must not
	// be told to clear its copy.
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if _, archivedAgain, skippedAgain, err := ArchiveSessions([]string{"s1"}, nil); err != nil {
		t.Fatal(err)
	} else if len(archivedAgain) != 0 || len(skippedAgain) != 1 {
		t.Fatalf("archived = %v, skipped = %v", archivedAgain, skippedAgain)
	}
}

func TestArchiveSessionsRefusesRunningSessions(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	state := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{
				"id":           "s1",
				"acpSessionId": "acp-1",
				"updatedAt":    "2026-01-01T00:00:00Z",
				"messages":     []any{map[string]any{"id": "m1", "role": "user"}},
			},
			map[string]any{
				"id":        "s2",
				"updatedAt": "2026-01-02T00:00:00Z",
				"messages":  []any{map[string]any{"id": "m2", "role": "user"}},
			},
		},
	}
	if err := Save(state); err != nil {
		t.Fatal(err)
	}
	_, archived, skipped, err := ArchiveSessions([]string{"s1", "s2"}, map[string]bool{"acp-1": true})
	if err != nil {
		t.Fatal(err)
	}
	if len(skipped) != 1 || skipped[0] != "s1" {
		t.Fatalf("skipped = %v", skipped)
	}
	if len(archived) != 1 || archived[0] != "s2" {
		t.Fatalf("archived = %v", archived)
	}
}

func TestCheckpointPreservesOtherSessions(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	initial := map[string]any{"version": 1, "sessions": []any{map[string]any{"id": "a", "messages": []any{map[string]any{"id": "old"}}}, map[string]any{"id": "b", "messages": []any{map[string]any{"id": "keep"}}}}}
	if err := Save(initial); err != nil {
		t.Fatal(err)
	}
	patch := map[string]any{"checkpoint": true, "savedAt": "now", "sessions": []any{map[string]any{"id": "a", "messages": []any{map[string]any{"id": "new"}}}}}
	if err := Save(patch); err != nil {
		t.Fatal(err)
	}
	got, ok := LoadMap()
	if !ok {
		t.Fatal("missing state")
	}
	items := sessionList(got["sessions"])
	if len(items) != 2 {
		t.Fatal("checkpoint removed another session")
	}
	if items[0]["messages"].([]any)[0].(map[string]any)["id"] != "new" {
		t.Fatal("checkpoint not restored")
	}
}

func TestRecoverySurvivesStalePanelSave(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	state := map[string]any{"version": 1, "sessions": []any{map[string]any{"id": "old", "messages": []any{map[string]any{"id": "m"}}}}}
	if err := Save(state); err != nil {
		t.Fatal(err)
	}
	recovery := map[string]any{"savedAt": "2099-01-01T00:00:00Z", "sessions": []any{map[string]any{"id": "recovered", "recoveryPending": true, "messages": []any{map[string]any{"id": "restored"}}}}}
	raw, _ := json.Marshal(recovery)
	if err := os.WriteFile(filepath.Join(home, ".opensider", "recovered-sessions.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	if err := Save(state); err != nil {
		t.Fatal(err)
	}
	got, ok := LoadMap()
	if !ok || len(sessionList(got["sessions"])) != 2 {
		t.Fatal("stale panel wiped recovery")
	}
}

func TestPatchImportsRecoveredSessionsIntoIndex(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	recovery := map[string]any{"savedAt": "2099-01-01T00:00:00Z", "sessions": []any{map[string]any{"id": "recovered", "recoveryPending": true, "messages": []any{map[string]any{"id": "restored"}}}}}
	raw, _ := json.Marshal(recovery)
	if err := os.MkdirAll(filepath.Join(home, ".opensider"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".opensider", "recovered-sessions.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	patch := map[string]any{"patch": true, "savedAt": "now", "sessionOrder": []any{}, "sessions": []any{}}
	if err := Save(patch); err != nil {
		t.Fatal(err)
	}
	index := readIndex(t, filepath.Join(home, ".opensider", "ui-state.json"))
	if len(sessionList(index["sessions"])) != 1 {
		t.Fatalf("recovery session lost from index: %v", index["sessions"])
	}
	got, ok := LoadMap()
	if !ok || len(sessionList(got["sessions"])) != 1 {
		t.Fatal("recovered session was not loaded")
	}
	if body := readIndex(t, filepath.Join(home, ".opensider", "sessions", "recovered.json")); len(body["messages"].([]any)) != 1 {
		t.Fatal("recovered session body was not split into its own file")
	}
}

func TestFullSavePreservesSessionsMissingFromPartialPanel(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	initial := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{"id": "kept", "messages": []any{map[string]any{"id": "m1"}}},
			map[string]any{"id": "gone", "messages": []any{map[string]any{"id": "m2"}}},
		},
	}
	if err := Save(initial); err != nil {
		t.Fatal(err)
	}
	partial := map[string]any{
		"version": 1,
		"savedAt": "partial",
		"sessions": []any{
			map[string]any{"id": "kept", "messages": []any{map[string]any{"id": "m3"}}},
		},
		"removedSessionIds": []any{"gone"},
	}
	if err := Save(partial); err != nil {
		t.Fatal(err)
	}
	state, ok := LoadMap()
	if !ok {
		t.Fatal("missing state")
	}
	ids := map[string]bool{}
	for _, session := range sessionList(state["sessions"]) {
		ids[str(session["id"])] = true
	}
	if len(ids) != 1 || !ids["kept"] {
		t.Fatalf("sessions after partial full save = %v", ids)
	}
}

func TestPatchUpdatesOnlyChangedSessions(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	initial := map[string]any{
		"version": 1,
		"savedAt": "first",
		"locale":  "en",
		"queues":  map[string]any{"a": []any{map[string]any{"id": "q1"}}},
		"sessions": []any{
			map[string]any{"id": "a", "updatedAt": "2026-01-01T00:00:00Z", "messages": []any{map[string]any{"id": "old"}}},
			map[string]any{"id": "b", "updatedAt": "2026-01-01T00:00:00Z", "messages": []any{map[string]any{"id": "keep"}}},
		},
	}
	if err := Save(initial); err != nil {
		t.Fatal(err)
	}
	fileA := filepath.Join(home, ".opensider", "sessions", "a.json")
	fileB := filepath.Join(home, ".opensider", "sessions", "b.json")
	infoB, err := os.Stat(fileB)
	if err != nil {
		t.Fatal(err)
	}
	oldB := infoB.ModTime()
	time.Sleep(20 * time.Millisecond)
	patch := map[string]any{
		"patch":        true,
		"savedAt":      "second",
		"locale":       "zh",
		"sessionOrder": []any{"a", "b"},
		"sessions": []any{
			map[string]any{"id": "a", "updatedAt": "2026-01-01T00:00:01Z", "messages": []any{map[string]any{"id": "new"}}},
		},
	}
	if err := Save(patch); err != nil {
		t.Fatal(err)
	}
	index := readIndex(t, filepath.Join(home, ".opensider", "ui-state.json"))
	if index["locale"] != "zh" || index["savedAt"] != "second" {
		t.Fatalf("settings were not patched: %v %v", index["locale"], index["savedAt"])
	}
	if _, exists := index["queues"]; exists {
		t.Fatal("omitted settings from a patch should clear the old value")
	}
	infoB, err = os.Stat(fileB)
	if err != nil {
		t.Fatal(err)
	}
	if !infoB.ModTime().Equal(oldB) {
		t.Fatal("an unchanged session file was rewritten by a patch")
	}
	bodyA := readIndex(t, fileA)
	if messages := bodyA["messages"].([]any); len(messages) != 1 || messages[0].(map[string]any)["id"] != "new" {
		t.Fatalf("changed session body not written: %v", bodyA["messages"])
	}
	got, ok := LoadMap()
	if !ok {
		t.Fatal("missing state")
	}
	items := sessionList(got["sessions"])
	if len(items) != 2 {
		t.Fatalf("sessions after patch = %d", len(items))
	}
	if items[1]["id"] != "b" || items[1]["messages"].([]any)[0].(map[string]any)["id"] != "keep" {
		t.Fatalf("unchanged session body lost: %v", items[1])
	}

	// An omitted session is preserved unless explicitly listed in removedSessionIds.
	stalePatch := map[string]any{
		"patch":        true,
		"savedAt":      "third",
		"locale":       "zh",
		"sessionOrder": []any{},
		"sessions":     []any{},
	}
	if err := Save(stalePatch); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(fileA); err != nil {
		t.Fatal("session missing from a partial patch was dropped")
	}
	if items := sessionList(readIndex(t, filepath.Join(home, ".opensider", "ui-state.json"))["sessions"]); len(items) != 2 {
		t.Fatalf("partial patch changed session count: %d", len(items))
	}

	// Explicit removal drops the session and its file; archived bodies are kept.
	archivePatch := map[string]any{
		"patch":             true,
		"savedAt":           "third",
		"locale":            "zh",
		"sessionOrder":      []any{"b"},
		"sessions":          []any{},
		"removedSessionIds": []any{"a"},
	}
	if err := Save(archivePatch); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(fileA); !os.IsNotExist(err) {
		t.Fatal("removed session file was left behind")
	}
	archivedState := map[string]any{
		"patch":        true,
		"savedAt":      "fourth",
		"locale":       "zh",
		"sessionOrder": []any{"b"},
		"sessions": []any{
			map[string]any{"id": "b", "archivedAt": "2026-01-01T00:00:02Z", "messages": []any{}},
		},
	}
	if err := Save(archivedState); err != nil {
		t.Fatal(err)
	}
	if bodyB := readIndex(t, fileB); len(bodyB["messages"].([]any)) != 1 {
		t.Fatal("archiving through a patch overwrote the body file")
	}
}

func TestDeletedSessionsTombstoneRemovesAndStaysDeleted(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	old := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	initial := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{"id": "a", "updatedAt": old, "messages": []any{map[string]any{"id": "m-a"}}},
			map[string]any{"id": "b", "updatedAt": old, "messages": []any{map[string]any{"id": "m-b"}}},
		},
	}
	if err := Save(initial); err != nil {
		t.Fatal(err)
	}
	deletedAt := time.Now().UTC().Format(time.RFC3339Nano)
	patch := map[string]any{
		"patch":           true,
		"savedAt":         deletedAt,
		"deletedSessions": map[string]any{"a": deletedAt},
		"sessionOrder":    []any{"b"},
		"sessions":        []any{},
	}
	if err := Save(patch); err != nil {
		t.Fatal(err)
	}
	index := readIndex(t, filepath.Join(home, ".opensider", "ui-state.json"))
	if len(sessionList(index["sessions"])) != 1 || str(sessionList(index["sessions"])[0]["id"]) != "b" {
		t.Fatalf("tombstoned session survived: %v", index["sessions"])
	}
	if _, err := os.Stat(filepath.Join(home, ".opensider", "sessions", "a.json")); !os.IsNotExist(err) {
		t.Fatal("tombstoned session body file was left behind")
	}
	if _, ok := index["deletedSessions"].(map[string]any)["a"]; !ok {
		t.Fatal("tombstone was not persisted")
	}

	// A stale panel that still holds the deleted session must not resurrect it.
	stale := map[string]any{
		"patch":        true,
		"savedAt":      time.Now().UTC().Format(time.RFC3339),
		"sessionOrder": []any{"b", "a"},
		"sessions": []any{
			map[string]any{"id": "a", "updatedAt": old, "messages": []any{map[string]any{"id": "m-a"}}},
		},
	}
	if err := Save(stale); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(home, ".opensider", "sessions", "a.json")); !os.IsNotExist(err) {
		t.Fatal("stale panel resurrected a tombstoned session")
	}
	if items := sessionList(readIndex(t, filepath.Join(home, ".opensider", "ui-state.json"))["sessions"]); len(items) != 1 {
		t.Fatalf("sessions after stale patch = %d", len(items))
	}
}

func TestDeletedSessionRecreatedAfterTombstoneSurvives(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	deletedAt := time.Now().Add(-time.Minute).UTC()
	old := deletedAt.Add(-time.Hour).UTC().Format(time.RFC3339)
	initial := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{"id": "a", "updatedAt": old, "messages": []any{map[string]any{"id": "m-old"}}},
		},
	}
	if err := Save(initial); err != nil {
		t.Fatal(err)
	}
	if err := Save(map[string]any{
		"patch":           true,
		"savedAt":         deletedAt.Format(time.RFC3339),
		"deletedSessions": map[string]any{"a": deletedAt.Format(time.RFC3339Nano)},
		"sessionOrder":    []any{},
		"sessions":        []any{},
	}); err != nil {
		t.Fatal(err)
	}
	recreatedAt := deletedAt.Add(30 * time.Second).UTC().Format(time.RFC3339)
	if err := Save(map[string]any{
		"patch":        true,
		"savedAt":      recreatedAt,
		"sessionOrder": []any{"a"},
		"sessions": []any{
			map[string]any{"id": "a", "updatedAt": recreatedAt, "messages": []any{map[string]any{"id": "m-new"}}},
		},
	}); err != nil {
		t.Fatal(err)
	}
	got, ok := LoadMap()
	if !ok {
		t.Fatal("missing state")
	}
	items := sessionList(got["sessions"])
	if len(items) != 1 || str(items[0]["id"]) != "a" {
		t.Fatalf("recreated session missing: %v", items)
	}
	if messages := items[0]["messages"].([]any); len(messages) != 1 || str(messages[0].(map[string]any)["id"]) != "m-new" {
		t.Fatalf("recreated body wrong: %v", messages)
	}
}

func TestRemovedSessionIdsPersistsTombstoneAgainstStaleReplay(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	old := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	initial := map[string]any{
		"version": 1,
		"sessions": []any{
			map[string]any{"id": "a", "updatedAt": old, "messages": []any{map[string]any{"id": "m-a"}}},
		},
	}
	if err := Save(initial); err != nil {
		t.Fatal(err)
	}
	if err := Save(map[string]any{
		"savedAt":           time.Now().UTC().Format(time.RFC3339),
		"removedSessionIds": []any{"a"},
		"sessions":          []any{},
	}); err != nil {
		t.Fatal(err)
	}
	index := readIndex(t, filepath.Join(home, ".opensider", "ui-state.json"))
	if len(sessionList(index["sessions"])) != 0 {
		t.Fatalf("removed session still indexed: %v", index["sessions"])
	}
	if _, ok := index["deletedSessions"].(map[string]any)["a"]; !ok {
		t.Fatal("removedSessionIds did not persist a tombstone")
	}
	// An older full-state replay still carrying the session must not bring it back.
	if err := Save(map[string]any{
		"savedAt": time.Now().UTC().Format(time.RFC3339),
		"sessions": []any{
			map[string]any{"id": "a", "updatedAt": old, "messages": []any{map[string]any{"id": "m-a"}}},
		},
	}); err != nil {
		t.Fatal(err)
	}
	if items := sessionList(readIndex(t, filepath.Join(home, ".opensider", "ui-state.json"))["sessions"]); len(items) != 0 {
		t.Fatalf("stale full state resurrected removed session: %v", items)
	}
}

func TestRecoveredSessionsSkipTombstonedEntries(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	old := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	deletedAt := time.Now().UTC().Format(time.RFC3339Nano)
	if err := Save(map[string]any{
		"version": 1,
		"savedAt": deletedAt,
		"deletedSessions": map[string]any{
			"recovered": deletedAt,
		},
		"sessions": []any{
			map[string]any{"id": "alive", "updatedAt": old, "messages": []any{map[string]any{"id": "m"}}},
		},
	}); err != nil {
		t.Fatal(err)
	}
	recovery := map[string]any{
		"savedAt": time.Now().UTC().Format(time.RFC3339),
		"sessions": []any{
			map[string]any{"id": "recovered", "updatedAt": old, "messages": []any{map[string]any{"id": "r"}}},
		},
	}
	raw, _ := json.Marshal(recovery)
	if err := os.WriteFile(filepath.Join(home, ".opensider", "recovered-sessions.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	got, ok := LoadMap()
	if !ok {
		t.Fatal("missing state")
	}
	for _, session := range sessionList(got["sessions"]) {
		if str(session["id"]) == "recovered" {
			t.Fatal("tombstoned recovery entry was resurrected")
		}
	}
}

func TestPruneTombstonesDropsExpiredGraves(t *testing.T) {
	now := time.Now()
	pruned := pruneTombstones(map[string]time.Time{
		"fresh": now.Add(-time.Hour),
		"stale": now.Add(-31 * 24 * time.Hour),
	})
	if _, ok := pruned["fresh"]; !ok {
		t.Fatal("fresh tombstone was pruned")
	}
	if _, ok := pruned["stale"]; ok {
		t.Fatal("expired tombstone was retained")
	}
}
