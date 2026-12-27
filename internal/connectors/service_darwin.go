//go:build darwin

package connectors

import (
	"fmt"
	"html"
	"os"
	"os/exec"
	"path/filepath"
)

const serviceLabel = "com.opensider.connectors"

func servicePlistPath() string {
	home := os.Getenv("HOME")
	if home == "" {
		home, _ = os.UserHomeDir()
	}
	return filepath.Join(home, "Library", "LaunchAgents", serviceLabel+".plist")
}

func InstallDaemonService(binary string) error {
	if binary == "" {
		binary = "opensider"
	}
	plistPath := servicePlistPath()
	if err := os.MkdirAll(filepath.Dir(plistPath), 0o755); err != nil {
		return err
	}
	logPath := filepath.Join(filepath.Dir(filepath.Dir(filepath.Dir(plistPath))), ".opensider", "connectors", "daemon.log")
	if home := os.Getenv("HOME"); home != "" {
		logPath = filepath.Join(home, ".opensider", "connectors", "daemon.log")
	}
	_ = os.MkdirAll(filepath.Dir(logPath), 0o700)
	plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>%s</string>
  <key>ProgramArguments</key>
  <array>
    <string>%s</string>
    <string>connectors</string>
    <string>daemon</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>%s</string>
  <key>StandardErrorPath</key><string>%s</string>
</dict>
</plist>
`, html.EscapeString(serviceLabel), html.EscapeString(binary), html.EscapeString(logPath), html.EscapeString(logPath))
	if err := os.WriteFile(plistPath, []byte(plist), 0o600); err != nil {
		return err
	}
	uid := os.Getuid()
	_ = exec.Command("launchctl", "bootout", fmt.Sprintf("gui/%d/%s", uid, serviceLabel)).Run()
	if out, err := exec.Command("launchctl", "bootstrap", fmt.Sprintf("gui/%d", uid), plistPath).CombinedOutput(); err == nil {
		return nil
	} else if out2, err2 := exec.Command("launchctl", "load", "-w", plistPath).CombinedOutput(); err2 == nil {
		return nil
	} else {
		return fmt.Errorf("launchctl bootstrap failed: %s; load failed: %s", string(out), string(out2))
	}
}

func UninstallDaemonService() error {
	uid := os.Getuid()
	_ = exec.Command("launchctl", "bootout", fmt.Sprintf("gui/%d/%s", uid, serviceLabel)).Run()
	_ = exec.Command("launchctl", "unload", "-w", servicePlistPath()).Run()
	err := os.Remove(servicePlistPath())
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

func DaemonServiceStatus() (string, error) {
	out, err := exec.Command("launchctl", "print", fmt.Sprintf("gui/%d/%s", os.Getuid(), serviceLabel)).Output()
	if err != nil {
		return "not-installed", nil
	}
	return "installed: " + string(out[:min(len(out), 200)]), nil
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
