//go:build windows

package connectors

import (
	"fmt"
	"os/exec"
	"strings"
)

const serviceTask = "OpenSiderConnectors"

func InstallDaemonService(binary string) error {
	if binary == "" {
		binary = "opensider.exe"
	}
	tr := fmt.Sprintf("\"%s\" connectors daemon", binary)
	out, err := exec.Command("schtasks", "/Create", "/TN", serviceTask, "/TR", tr, "/SC", "ONLOGON", "/RL", "LIMITED", "/F").CombinedOutput()
	if err != nil {
		return fmt.Errorf("schtasks create: %s", strings.TrimSpace(string(out)))
	}
	_, _ = exec.Command("schtasks", "/Run", "/TN", serviceTask).CombinedOutput()
	return nil
}

func UninstallDaemonService() error {
	out, err := exec.Command("schtasks", "/Delete", "/TN", serviceTask, "/F").CombinedOutput()
	if err != nil {
		return fmt.Errorf("schtasks delete: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

func DaemonServiceStatus() (string, error) {
	out, err := exec.Command("schtasks", "/Query", "/TN", serviceTask).Output()
	if err != nil {
		return "not-installed", nil
	}
	return "installed: " + strings.TrimSpace(string(out)), nil
}
