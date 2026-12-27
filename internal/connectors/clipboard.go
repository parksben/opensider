package connectors

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

func readClipboard() (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	switch runtime.GOOS {
	case "darwin":
		return runClipboardCommand(ctx, "pbpaste")
	case "windows":
		return runClipboardCommand(ctx, "powershell", "-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw")
	default:
		commands := [][]string{
			{"wl-paste", "--no-newline"},
			{"xclip", "-selection", "clipboard", "-out"},
			{"xsel", "--clipboard", "--output"},
		}
		var lastErr error
		for _, item := range commands {
			out, err := runClipboardCommand(ctx, item[0], item[1:]...)
			if err == nil {
				return out, nil
			}
			lastErr = err
		}
		if lastErr == nil {
			lastErr = errors.New("no clipboard tool is available")
		}
		return "", lastErr
	}
}

func clearClipboard() {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	switch runtime.GOOS {
	case "darwin":
		runClipboardInput(ctx, "", "pbcopy")
	case "windows":
		_ = exec.CommandContext(ctx, "powershell", "-NoProfile", "-NonInteractive", "-Command", "Set-Clipboard -Value ''").Run()
	default:
		if err := runClipboardInput(ctx, "", "wl-copy"); err != nil {
			if err := runClipboardInput(ctx, "", "xclip", "-selection", "clipboard"); err != nil {
				_ = runClipboardInput(ctx, "", "xsel", "--clipboard", "--input")
			}
		}
	}
}

func runClipboardCommand(ctx context.Context, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Env = mergedEnv(nil)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = err.Error()
		}
		return "", fmt.Errorf("%s failed: %s", name, detail)
	}
	return stdout.String(), nil
}

func runClipboardInput(ctx context.Context, input string, name string, args ...string) error {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Env = mergedEnv(nil)
	cmd.Stdin = strings.NewReader(input)
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("%s failed: %w", name, err)
	}
	return nil
}
