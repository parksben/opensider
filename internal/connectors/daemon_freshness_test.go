package connectors

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/parksben/opensider/internal/version"
)

func TestStatusPayloadReportsDaemonVersion(t *testing.T) {
	previous := version.Version
	t.Cleanup(func() { version.Version = previous })
	version.Version = "v0.12.2"
	status := NewDaemon().statusPayload()
	if status["version"] != "0.12.2" {
		t.Fatalf("status version = %v, want 0.12.2", status["version"])
	}
}

func TestDaemonStatusCompatible(t *testing.T) {
	previous := version.Version
	t.Cleanup(func() { version.Version = previous })
	version.Version = "v0.12.2"

	bin := filepath.Join(t.TempDir(), "opensider")
	if err := os.WriteFile(bin, []byte("binary"), 0o755); err != nil {
		t.Fatal(err)
	}
	mtime := time.Now().Add(-time.Minute)
	if err := os.Chtimes(bin, mtime, mtime); err != nil {
		t.Fatal(err)
	}
	now := float64(time.Now().UnixMilli())

	if !DaemonStatusCompatible(map[string]any{"version": "0.12.2", "startedAt": now}, bin) {
		t.Fatal("matching fresh daemon should be compatible")
	}
	if DaemonStatusCompatible(map[string]any{"version": "0.12.2", "startedAt": float64(mtime.Add(-10 * time.Second).UnixMilli())}, bin) {
		t.Fatal("daemon started before the binary mtime must be stale")
	}
	if DaemonStatusCompatible(map[string]any{"version": "0.11.0", "startedAt": now}, bin) {
		t.Fatal("daemon with another version must be stale")
	}
	if DaemonStatusCompatible(map[string]any{"startedAt": now}, bin) {
		t.Fatal("daemon without a version must be stale")
	}
	if DaemonStatusCompatible(nil, bin) {
		t.Fatal("nil status must be stale")
	}
	if !DaemonStatusCompatible(map[string]any{"version": "0.12.2", "startedAt": now}, filepath.Join(t.TempDir(), "missing")) {
		t.Fatal("missing binary path should fall back to the version check")
	}
}
