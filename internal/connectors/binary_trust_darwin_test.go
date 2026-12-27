//go:build darwin

package connectors

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func setTestQuarantine(t *testing.T, path string) {
	t.Helper()
	const value = "0081;6b310e1f;Chrome;"
	if out, err := exec.Command("/usr/bin/xattr", "-w", "com.apple.quarantine", value, path).CombinedOutput(); err != nil {
		t.Skipf("cannot set quarantine xattr: %v %s", err, out)
	}
	if readTestQuarantine(path) == "" {
		t.Skip("quarantine attribute was not persisted")
	}
}

func readTestQuarantine(path string) string {
	out, err := exec.Command("/usr/bin/xattr", "-p", "com.apple.quarantine", path).Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func TestResolveBinaryClearsConnectorQuarantine(t *testing.T) {
	dir := t.TempDir()
	pkgBin := filepath.Join(dir, "pkg", "bin")
	if err := os.MkdirAll(pkgBin, 0o755); err != nil {
		t.Fatal(err)
	}
	wrapper := filepath.Join(pkgBin, "meegle.js")
	if err := os.WriteFile(wrapper, []byte("#!/usr/bin/env node\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	native := filepath.Join(pkgBin, "meegle-darwin-arm64")
	if err := os.WriteFile(native, []byte("native"), 0o755); err != nil {
		t.Fatal(err)
	}
	linkDir := filepath.Join(dir, "bin")
	if err := os.MkdirAll(linkDir, 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(linkDir, "meegle")
	if err := os.Symlink(wrapper, link); err != nil {
		t.Fatal(err)
	}
	setTestQuarantine(t, wrapper)
	setTestQuarantine(t, native)

	got, err := resolveBinary(link)
	if err != nil {
		t.Fatal(err)
	}
	if got != link {
		t.Fatalf("resolveBinary(%q) = %q, want original symlink", link, got)
	}
	if q := readTestQuarantine(wrapper); q != "" {
		t.Fatalf("meegle wrapper still quarantined: %q", q)
	}
	if q := readTestQuarantine(native); q != "" {
		t.Fatalf("meegle native sibling still quarantined: %q", q)
	}

	larkPkg := filepath.Join(dir, "larkpkg")
	larkScripts := filepath.Join(larkPkg, "scripts")
	larkBin := filepath.Join(larkPkg, "bin")
	if err := os.MkdirAll(larkScripts, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(larkBin, 0o755); err != nil {
		t.Fatal(err)
	}
	larkRun := filepath.Join(larkScripts, "run.js")
	if err := os.WriteFile(larkRun, []byte("#!/usr/bin/env node\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	larkNative := filepath.Join(larkBin, "lark-cli")
	if err := os.WriteFile(larkNative, []byte("native"), 0o755); err != nil {
		t.Fatal(err)
	}
	larkLink := filepath.Join(linkDir, "lark-cli")
	if err := os.Symlink(larkRun, larkLink); err != nil {
		t.Fatal(err)
	}
	setTestQuarantine(t, larkRun)
	setTestQuarantine(t, larkNative)
	if _, err := resolveBinary(larkLink); err != nil {
		t.Fatal(err)
	}
	if q := readTestQuarantine(larkRun); q != "" {
		t.Fatalf("lark-cli wrapper still quarantined: %q", q)
	}
	if q := readTestQuarantine(larkNative); q != "" {
		t.Fatalf("lark-cli native binary still quarantined: %q", q)
	}
}
