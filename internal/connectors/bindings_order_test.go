package connectors

import "testing"

func TestSortedBindingsOrdersByLastCompleted(t *testing.T) {
	state := &FeishuState{Bindings: map[string]*FeishuBinding{
		"a": {ChatID: "a", LastCompletedAt: 1000, UpdatedAt: 9000, CreatedAt: 100},
		"b": {ChatID: "b", LastCompletedAt: 3000, UpdatedAt: 100, CreatedAt: 100},
		"c": {ChatID: "c", LastCompletedAt: 2000, UpdatedAt: 2000, CreatedAt: 100},
		"d": {ChatID: "d", LastCompletedAt: 2000, UpdatedAt: 5000, CreatedAt: 100},
		"e": {ChatID: "e", UpdatedAt: 10, CreatedAt: 100},
		"f": {ChatID: "f", UpdatedAt: 10, CreatedAt: 100},
	}}
	want := []string{"b", "d", "c", "a", "e", "f"}
	for attempt := 0; attempt < 20; attempt++ {
		got := SortedBindings(state)
		if len(got) != len(want) {
			t.Fatalf("got %d bindings, want %d", len(got), len(want))
		}
		for i, chatID := range want {
			if got[i].ChatID != chatID {
				t.Fatalf("attempt %d order = %v, want %v", attempt, bindingChatIDs(got), want)
			}
		}
	}
	if got := SortedBindings(nil); len(got) != 0 {
		t.Fatalf("nil state should return empty slice, got %v", got)
	}
}

func TestMarkBindingCompletedPersistsLatestCompletion(t *testing.T) {
	setupTestHome(t)
	if err := SaveFeishuState(&FeishuState{Bindings: map[string]*FeishuBinding{
		"chat": {ChatID: "chat", SessionID: "session-1", Origin: "session", CreatedAt: 1, UpdatedAt: 2},
	}}); err != nil {
		t.Fatal(err)
	}
	d := &Daemon{}
	d.markBindingCompleted("session-1", 5000)
	state, err := LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if got := state.Bindings["chat"].LastCompletedAt; got != 5000 {
		t.Fatalf("lastCompletedAt = %d, want 5000", got)
	}
	d.markBindingCompleted("session-1", 4000)
	state, err = LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if got := state.Bindings["chat"].LastCompletedAt; got != 5000 {
		t.Fatalf("older completion moved lastCompletedAt to %d", got)
	}
	d.markBindingCompleted("feishu-main", 9000)
	d.markBindingCompleted("unknown", 9000)
	state, err = LoadFeishuState()
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Bindings) != 1 || state.Bindings["chat"].LastCompletedAt != 5000 {
		t.Fatalf("unexpected state after unrelated completions: %+v", state.Bindings)
	}
}

func bindingChatIDs(bindings []FeishuBinding) []string {
	ids := make([]string, len(bindings))
	for i, binding := range bindings {
		ids[i] = binding.ChatID
	}
	return ids
}
