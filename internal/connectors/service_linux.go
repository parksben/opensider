//go:build linux

package connectors

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

const serviceUnit = "opensider-connectors.service"

func servicePath() string {
	home := os.Getenv("HOME")
	if home == "" {
		home, _ = os.UserHomeDir()
	}
	return filepath.Join(home, ".config", "systemd", "user", serviceUnit)
}

func InstallDaemonService(binary string) error {
	if binary == "" {
		binary = "opensider"
	}
	path := servicePath()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	unit := fmt.Sprintf(`[Unit]
Description=OpenSider Connectors daemon

[Service]
Type=simple
ExecStart="%s" connectors daemon
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
`, strings.ReplaceAll(binary, `"`, `\"`))
	if err := os.WriteFile(path, []byte(unit), 0o600); err != nil {
		return err
	}
	if out, err := exec.Command("systemctl", "--user", "daemon-reload").CombinedOutput(); err != nil {
		return fmt.Errorf("systemctl daemon-reload: %s", string(out))
	}
	if out, err := exec.Command("systemctl", "--user", "enable", "--now", serviceUnit).CombinedOutput(); err != nil {
		return fmt.Errorf("systemctl enable --now: %s", string(out))
	}
	return nil
}

func UninstallDaemonService() error {
	_ = exec.Command("systemctl", "--user", "disable", "--now", serviceUnit).Run()
	err := os.Remove(servicePath())
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

func DaemonServiceStatus() (string, error) {
	out, err := exec.Command("systemctl", "--user", "is-active", serviceUnit).Output()
	if err != nil {
		return "not-installed", nil
	}
	return strings.TrimSpace(string(out)), nil
}
