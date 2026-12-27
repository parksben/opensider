//go:build darwin

package connectors

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// prepareConnectorBinary clears the quarantine attribute that Chrome-hosted
// installs can stamp on downloaded npm binaries. Without this, Gatekeeper
// blocks the first exec (for example meegle's sibling native binary) behind a
// verification dialog and command timeouts fire before the user can confirm.
func prepareConnectorBinary(command, binary string) string {
	base := strings.ToLower(executableBase(command))
	switch base {
	case "lark-cli", "lark", "meegle", "gh", "glab":
	default:
		return binary
	}
	resolved, err := filepath.EvalSymlinks(binary)
	if err != nil || resolved == "" {
		resolved = binary
	}
	clearQuarantine(resolved)
	switch base {
	case "meegle":
		// The npm wrapper (bin/meegle.js) spawns a sibling platform binary such
		// as bin/meegle-darwin-arm64, so trusting only the wrapper is not enough.
		dir := filepath.Dir(resolved)
		entries, err := os.ReadDir(dir)
		if err != nil {
			return binary
		}
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			name := entry.Name()
			if strings.HasPrefix(name, "meegle-") && !strings.HasSuffix(strings.ToLower(name), ".js") {
				clearQuarantine(filepath.Join(dir, name))
			}
		}
	case "lark-cli", "lark":
		// @larksuite/cli's entry (scripts/run.js) spawns ../bin/lark-cli.
		dir := filepath.Dir(resolved)
		for _, candidate := range []string{
			filepath.Join(dir, "..", "bin", "lark-cli"),
			filepath.Join(dir, "..", "bin", "lark-cli.exe"),
			filepath.Join(dir, "lark-cli"),
			filepath.Join(dir, "lark-cli.exe"),
		} {
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				clearQuarantine(candidate)
			}
		}
	}
	return binary
}

func clearQuarantine(path string) {
	_ = exec.Command("/usr/bin/xattr", "-d", "com.apple.quarantine", path).Run()
}
