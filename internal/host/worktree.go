package host

// worktreePromptPreamble 把本地仓库并行开发的默认行为规范注入每轮 prompt：
// 先判断是否已有其它 Agent 任务在同一工程工作，有则优先用独立 worktree，
// 完成后先让用户确认是否提交和合并。
func worktreePromptPreamble() string {
	return "[OpenSider worktree]\n" +
		"When the user asks you to modify code in a local repository, first check whether another Agent task is working on the same project (for example other active sessions, `git worktree list`, or uncommitted changes). " +
		"If another task is or may be modifying the same repository, prefer creating a separate `git worktree` with its own branch instead of editing the shared checkout, and leave other worktrees and their uncommitted changes untouched. " +
		"When development is finished, report the worktree path, branch, and a brief change/test summary, then ask the user to confirm whether to commit and merge; do not commit or merge without the user's confirmation.\n\n"
}
