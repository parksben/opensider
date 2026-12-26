package host

import (
	"strings"
	"testing"
)

func TestWorktreePromptPreambleCoversParallelDevelopmentRules(t *testing.T) {
	got := worktreePromptPreamble()
	if !strings.HasPrefix(got, "[OpenSider worktree]\n") {
		t.Fatalf("missing worktree preamble header: %q", got)
	}
	for _, want := range []string{
		"another Agent task is working on the same project",
		"git worktree list",
		"separate `git worktree` with its own branch",
		"leave other worktrees and their uncommitted changes untouched",
		"ask the user to confirm whether to commit and merge",
		"do not commit or merge without the user's confirmation",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("worktree preamble missing %q", want)
		}
	}
}
