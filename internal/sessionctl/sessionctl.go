package sessionctl

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

const EnvControlDir = "OPENSIDER_SESSION_CONTROL_DIR"

var ErrTimeout = errors.New("timed out waiting for OpenSider panel")

type Command struct {
	ID        string         `json:"id"`
	Action    string         `json:"action"`
	Args      map[string]any `json:"args,omitempty"`
	Root      string         `json:"root,omitempty"`
	CreatedAt time.Time      `json:"createdAt"`
}

type Result struct {
	ID    string `json:"id"`
	OK    bool   `json:"ok"`
	Data  any    `json:"data,omitempty"`
	Error string `json:"error,omitempty"`
}

func CommandsDir() string { return CommandsDirAt(paths.SessionControlRoot()) }
func ResultsDir() string  { return ResultsDirAt(paths.SessionControlRoot()) }

func CommandsDirAt(root string) string { return filepath.Join(root, "session-commands") }
func ResultsDirAt(root string) string  { return filepath.Join(root, "session-results") }

// HostHeartbeatPathAt is touched regularly by the OpenSider Host process while it is
// watching session commands. The connector daemon checks it before forwarding panel-only
// commands so Agents fail fast instead of waiting on a dead Host.
func HostHeartbeatPathAt(root string) string { return filepath.Join(root, "host.alive") }

func TouchHostHeartbeat(root string) error {
	if strings.TrimSpace(root) == "" {
		root = paths.SessionControlRoot()
	}
	if err := os.MkdirAll(root, 0o700); err != nil {
		return err
	}
	return os.WriteFile(HostHeartbeatPathAt(root), []byte(time.Now().UTC().Format(time.RFC3339Nano)), 0o600)
}

func HostHeartbeatFresh(root string, maxAge time.Duration) bool {
	if strings.TrimSpace(root) == "" {
		root = paths.SessionControlRoot()
	}
	info, err := os.Stat(HostHeartbeatPathAt(root))
	if err != nil || info.IsDir() {
		return false
	}
	return time.Since(info.ModTime()) <= maxAge
}

func ensureDirs() error { return ensureDirsAt(paths.SessionControlRoot()) }

func ensureDirsAt(root string) error {
	if err := os.MkdirAll(CommandsDirAt(root), 0o755); err != nil {
		return err
	}
	return os.MkdirAll(ResultsDirAt(root), 0o755)
}

func NewID() string {
	var buf [10]byte
	if _, err := rand.Read(buf[:]); err == nil {
		return "sess-" + hex.EncodeToString(buf[:])
	}
	return "sess-" + time.Now().UTC().Format("20060102150405.000000000")
}

func WriteCommand(cmd Command) error {
	return WriteCommandAt(paths.SessionControlRoot(), cmd)
}

func WriteCommandAt(root string, cmd Command) error {
	if strings.TrimSpace(root) == "" {
		root = paths.SessionControlRoot()
	}
	if strings.TrimSpace(cmd.ID) == "" {
		cmd.ID = NewID()
	}
	if cmd.CreatedAt.IsZero() {
		cmd.CreatedAt = time.Now().UTC()
	}
	if strings.TrimSpace(cmd.Root) == "" {
		cmd.Root = root
	}
	if err := ensureDirsAt(root); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(cmd, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(CommandsDirAt(root), cmd.ID+".json"), append(raw, '\n'))
}

func WriteResult(res Result) error { return WriteResultAt(paths.SessionControlRoot(), res) }

func WriteResultAt(root string, res Result) error {
	if strings.TrimSpace(root) == "" {
		root = paths.SessionControlRoot()
	}
	if err := ensureDirsAt(root); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(res, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(ResultsDirAt(root), res.ID+".json"), append(raw, '\n'))
}

func WaitResult(id string, timeout time.Duration) (Result, error) {
	return WaitResultAt(paths.SessionControlRoot(), id, timeout)
}

func WaitResultAt(root, id string, timeout time.Duration) (Result, error) {
	if strings.TrimSpace(root) == "" {
		root = paths.SessionControlRoot()
	}
	path := filepath.Join(ResultsDirAt(root), id+".json")
	deadline := time.Now().Add(timeout)
	for {
		raw, err := os.ReadFile(path)
		if err == nil && len(raw) > 0 {
			var res Result
			if err := json.Unmarshal(raw, &res); err == nil {
				_ = os.Remove(path)
				return res, nil
			}
		}
		if !time.Now().Before(deadline) {
			_ = os.Remove(filepath.Join(CommandsDirAt(root), id+".json"))
			return Result{}, ErrTimeout
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func writeAtomic(path string, raw []byte) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if _, err := tmp.Write(raw); err != nil {
		_ = tmp.Close()
		_ = os.Remove(name)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(name)
		return err
	}
	if err := os.Rename(name, path); err != nil {
		_ = os.Remove(name)
		return err
	}
	return nil
}
