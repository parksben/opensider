//go:build !windows

package connectors

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

func writeFakeLarkConsumer(t *testing.T) (string, string) {
	t.Helper()
	dir := t.TempDir()
	childPIDFile := filepath.Join(dir, "child.pid")
	script := filepath.Join(dir, "lark-cli")
	content := fmt.Sprintf("#!/bin/sh\nsleep 30 &\necho $! > \"%s\"\nwait\n", childPIDFile)
	if err := os.WriteFile(script, []byte(content), 0o755); err != nil {
		t.Fatal(err)
	}
	return script, childPIDFile
}

func waitForPIDFile(t *testing.T, path string) int {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		raw, err := os.ReadFile(path)
		if err == nil {
			if pid, convErr := strconv.Atoi(strings.TrimSpace(string(raw))); convErr == nil && pid > 0 {
				return pid
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("child pid file %s was not written", path)
	return 0
}

func waitForProcessExit(t *testing.T, pid int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if !processAlive(pid) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("process %d is still alive", pid)
}

func startFakeConsumer(t *testing.T) (*exec.Cmd, int, int) {
	t.Helper()
	script, childFile := writeFakeLarkConsumer(t)
	cmd := exec.Command(script, "--profile", "opensider-test", "event", "consume", "im.message.receive_v1", "--as", "bot")
	prepareConsumerProcess(cmd)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	childPID := waitForPIDFile(t, childFile)
	return cmd, cmd.Process.Pid, childPID
}

func TestTerminateConsumerProcessKillsProcessGroup(t *testing.T) {
	setupTestHome(t)
	cmd, pid, childPID := startFakeConsumer(t)
	terminateConsumerProcess(pid)
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		killConsumerProcess(pid)
		t.Fatal("consumer wrapper did not exit after SIGTERM")
	}
	killConsumerProcess(pid)
	waitForProcessExit(t, pid)
	waitForProcessExit(t, childPID)
}

func TestCleanupStaleConsumerProcessesKillsConsumerGroup(t *testing.T) {
	setupTestHome(t)
	cmd, pid, childPID := startFakeConsumer(t)
	registerConsumerProcess(pid, "opensider-test")
	deadline := time.Now().Add(2 * time.Second)
	for !consumerProcessGroupMatches(pid, "opensider-test") && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if !consumerProcessGroupMatches(pid, "opensider-test") {
		killConsumerProcess(pid)
		_ = cmd.Wait()
		t.Fatal("fake consumer group was not detected")
	}
	cleanupStaleConsumerProcesses()
	_ = cmd.Wait()
	waitForProcessExit(t, pid)
	waitForProcessExit(t, childPID)
	if _, err := os.Stat(consumerRegistryPath()); !os.IsNotExist(err) {
		t.Fatalf("stale consumer registry was not removed: %v", err)
	}
}

func TestRunConsumerCancelsProcessGroupAndUnregisters(t *testing.T) {
	setupTestHome(t)
	binDir := filepath.Join(paths.SidebarHome(), "runtime", "bin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		t.Fatal(err)
	}
	childFile := filepath.Join(t.TempDir(), "child.pid")
	t.Setenv("FAKE_CONSUMER_CHILD_FILE", childFile)
	script := filepath.Join(binDir, "lark-cli")
	content := "#!/bin/sh\nsleep 30 &\necho $! > \"$FAKE_CONSUMER_CHILD_FILE\"\nwait\n"
	if err := os.WriteFile(script, []byte(content), 0o755); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	d := NewDaemon()
	errCh := make(chan error, 1)
	go func() { errCh <- d.runConsumer(ctx, "opensider-test", "im.message.receive_v1") }()
	childPID := waitForPIDFile(t, childFile)
	cancel()
	select {
	case err := <-errCh:
		if err != nil {
			t.Fatalf("runConsumer returned error on cancellation: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("runConsumer did not stop after cancellation")
	}
	waitForProcessExit(t, childPID)
	if _, err := os.Stat(consumerRegistryPath()); !os.IsNotExist(err) {
		t.Fatalf("consumer registry should be empty after stop: %v", err)
	}
}
