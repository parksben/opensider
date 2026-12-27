package secretstore

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestFileBackendRoundTrip(t *testing.T) {
	t.Setenv("OPENSIDER_SECRET_BACKEND", "file")
	dir := t.TempDir()
	store := New("opensider-test", dir)
	if store.Backend() != fileBackend {
		t.Fatalf("backend = %q", store.Backend())
	}
	if err := store.Set("github/token", "ghp_secret_value"); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "secrets.enc"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "ghp_secret_value") {
		t.Fatal("secret leaked in plaintext")
	}
	info, err := os.Stat(filepath.Join(dir, "secrets.enc"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o", info.Mode().Perm())
	}
	reloaded := New("opensider-test", dir)
	got, err := reloaded.Get("github/token")
	if err != nil {
		t.Fatal(err)
	}
	if got != "ghp_secret_value" {
		t.Fatalf("got %q", got)
	}
	if err := reloaded.Delete("github/token"); err != nil {
		t.Fatal(err)
	}
	if reloaded.Has("github/token") {
		t.Fatal("deleted secret still present")
	}
}
